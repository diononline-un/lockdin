import { and, asc, eq, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db, pool } from "../db";
import {
  activityEvents,
  commitmentCashbackEvents,
  commitmentPasses,
  emailLogs,
  freezeRequests,
  invoices,
  ledgerEntries,
  makeUpCredits,
  otpCodes,
  pactMembers,
  pacts,
  sessions,
  smsLogs,
  users,
  weeklyEvaluations,
  workouts,
} from "../db/schema";
import { getConfig, isLimP2pEnabled } from "./config";
import { timingSafeCompare } from "./crypto";
import { sendGraceWarningEmail } from "./email";
import { evaluateCommitmentBlock } from "./engine/commitment-pass";
import {
  getCurrentWeekIndex,
  getWeekBounds,
  isWeekReadyToFinalize,
  reconcileWeekWithMakeUps,
} from "./engine/evaluator";
import {
  buildLimMonthlyExternalRef,
  buildLimMonthlyIdempotencyKey,
  computeLimMonthlyCharge,
  getBillingMonthUtc,
  groupUnpaidWeeklyPenaltiesByMember,
} from "./engine/lim-billing";
import {
  chargeOffSessionPaymentIntent,
  type OffSessionChargeResult,
} from "./payments/stripe";
import { sendWebPushToUser } from "./push";
import { checkRateLimit, cleanupExpiredRateLimits } from "./rate-limit";
import { releaseMaturedReferralCommissions } from "./referrals";
import { sendSms } from "./sms";

/** Dedicated session-level advisory lock ID preventing overlapping cron executions. */
export const CRON_ADVISORY_LOCK_ID = 88442211;

export function verifyCronAuthorization(request: Request): boolean {
  const { cronSecret } = getConfig();
  if (!cronSecret || cronSecret.length < 8) {
    return false;
  }

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeCompare(token, cronSecret)) {
      return true;
    }
  }

  const customHeader = request.headers.get("x-cron-secret")?.trim();
  if (customHeader && timingSafeCompare(customHeader, cronSecret)) {
    return true;
  }

  return false;
}

export interface CronRunSummary {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  weeksFinalized: number;
  pactsCompleted: number;
  commitmentBlocksEvaluated: number;
  commitmentPassesCompleted: number;
  limChargesSettled: number;
  limChargesGrace: number;
  limChargesWaivedByCap: number;
  defaultsTriggered: number;
  referralsReleased: number;
  urgencyAlertsSent: number;
  rateLimitsCleaned: number;
  errors: string[];
}

/**
 * Phase 2 outbox commit shared by normal monthly billing and stuck-pending recovery (RT-H02).
 * Uses `WHERE status = 'pending'` CAS so concurrent workers never double-book fees or emails.
 */
async function commitLimChargeOutcome(params: {
  chargeId: string;
  pact: typeof pacts.$inferSelect;
  user: typeof users.$inferSelect | undefined;
  billingMonth: string;
  entryIds: string[];
  feeAmountCents: number;
  totalChargeCents: number;
  chargeResult: OffSessionChargeResult;
  now: Date;
}): Promise<"settled" | "grace_period" | "skipped"> {
  const { chargeId, pact, user, billingMonth, entryIds, feeAmountCents, totalChargeCents, chargeResult, now } = params;

  if (chargeResult.ok) {
    const settled = await db.transaction(async (tx) => {
      const [updatedCharge] = await tx
        .update(ledgerEntries)
        .set({
          status: "settled",
          stripePaymentIntentId: chargeResult.paymentIntentId,
          metaJson: {
            billingMonth,
            underlyingEntryIds: entryIds,
            mockPayment: chargeResult.mock,
          },
          updatedAt: now,
        })
        .where(
          and(
            eq(ledgerEntries.id, chargeId),
            eq(ledgerEntries.status, "pending")
          )
        )
        .returning({ id: ledgerEntries.id });

      if (!updatedCharge) return false;

      if (entryIds.length > 0) {
        await tx
          .update(ledgerEntries)
          .set({ status: "settled", updatedAt: now })
          .where(inArray(ledgerEntries.id, entryIds));
      }

      if (feeAmountCents > 0) {
        const vatCents = feeAmountCents - Math.round((feeAmountCents * 100) / 119);

        // RT-M12: Record platform_fee ledger row alongside invoice (principal=0 keeps K-01 intact).
        await tx
          .insert(ledgerEntries)
          .values({
            pactId: pact.id,
            userId: user?.id ?? pact.creatorId,
            type: "platform_fee",
            amountCents: feeAmountCents,
            principalAmountCents: 0,
            feeAmountCents,
            currency: pact.currency,
            status: "settled",
            billingMonth,
            stripePaymentIntentId: chargeResult.paymentIntentId,
            externalRef: `platform_fee:${updatedCharge.id}`,
            metaJson: {
              billingMonth,
              mockPayment: chargeResult.mock,
            },
          })
          .onConflictDoNothing();

        await tx
          .insert(invoices)
          .values({
            userId: user?.id ?? pact.creatorId,
            provider: "stripe_lim_fee",
            externalId: `lim_fee_${updatedCharge.id}`,
            kind: "lim_service_fee",
            grossAmountCents: feeAmountCents,
            vatAmountCents: Math.max(0, vatCents),
            morFeeCents: 0,
            netAmountCents: Math.max(0, feeAmountCents - vatCents),
            currency: pact.currency,
            status: "paid",
          })
          .onConflictDoNothing();
      }

      return true;
    });

    return settled ? "settled" : "skipped";
  }

  const safeGraceHours = Math.max(168, Math.min(336, pact.rulesJson.gracePeriodHours));
  const graceDeadlineAt = new Date(now.getTime() + safeGraceHours * 60 * 60 * 1000);

  const transitionedToGrace = await db.transaction(async (tx) => {
    const [updatedCharge] = await tx
      .update(ledgerEntries)
      .set({
        status: "grace_period",
        graceDeadlineAt,
        stripePaymentIntentId: chargeResult.paymentIntentId,
        metaJson: {
          billingMonth,
          underlyingEntryIds: entryIds,
          failureCode: chargeResult.failureCode,
          mockPayment: chargeResult.mock,
        },
        updatedAt: now,
      })
      .where(
        and(
          eq(ledgerEntries.id, chargeId),
          eq(ledgerEntries.status, "pending")
        )
      )
      .returning({ id: ledgerEntries.id });

    if (!updatedCharge) return false;

    if (entryIds.length > 0) {
      await tx
        .update(ledgerEntries)
        .set({
          status: "grace_period",
          graceDeadlineAt,
          updatedAt: now,
        })
        .where(inArray(ledgerEntries.id, entryIds));
    }

    return true;
  });

  if (!transitionedToGrace) {
    return "skipped";
  }

  if (user && !user.deletedAt) {
    await sendGraceWarningEmail({
      userId: user.id,
      toEmail: user.email,
      locale: user.locale,
      pactTitle: pact.title,
      billingMonth,
      totalChargeCents,
      currency: pact.currency,
      graceDeadlineAt,
    });

    if (user.smsAlertsEnabled && user.phoneNumber && user.phoneVerifiedAt) {
      await sendSms({
        userId: user.id,
        toNumber: user.phoneNumber,
        purpose: "grace_warning",
        message: `LOCKDIN: Payment failed for ${pact.title} (${billingMonth}). Update card before ${graceDeadlineAt.toISOString().slice(0, 10)}.`,
      });
    }
  }

  return "grace_period";
}

export async function runCronTick(now = new Date()): Promise<CronRunSummary> {
  const summary: CronRunSummary = {
    ok: true,
    skipped: false,
    weeksFinalized: 0,
    pactsCompleted: 0,
    commitmentBlocksEvaluated: 0,
    commitmentPassesCompleted: 0,
    limChargesSettled: 0,
    limChargesGrace: 0,
    limChargesWaivedByCap: 0,
    defaultsTriggered: 0,
    referralsReleased: 0,
    urgencyAlertsSent: 0,
    rateLimitsCleaned: 0,
    errors: [],
  };

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    const lockRes = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [CRON_ADVISORY_LOCK_ID]
    );
    lockAcquired = Boolean(lockRes.rows[0]?.locked);

    if (!lockAcquired) {
      return { ...summary, skipped: true, reason: "LOCK_HELD" };
    }

    // ------------------------------------------------------------------
    // STEP 1: Weekly finalization (timezone-safe + late grace + skip defaulted)
    // ------------------------------------------------------------------
    const activePacts = await db.select().from(pacts).where(eq(pacts.status, "active"));

    for (const pact of activePacts) {
      const lastWeekIndex = Math.max(0, pact.durationWeeks - 1);
      const members = await db
        .select()
        .from(pactMembers)
        .where(eq(pactMembers.pactId, pact.id));

      // CRITICAL [H-07]: Defaulted & withdrawn members receive NO further weekly penalties.
      const evaluableMembers = members.filter(
        (m) => m.status === "active" || m.status === "signed"
      );
      // CRITICAL [RT-K02]: Align 1v1 LIM check with vote/route.ts (active members only).
      const activeMembers = members.filter((m) => m.status === "active");
      const treatDisputedAsVerified =
        pact.stakeMode === "locked_in_mode" && activeMembers.length <= 2;

      let allWeeksReady = true;
      let hadPactError = false;
      // CRITICAL [NEW-H01]: Skip later weeks for a member if an earlier week fails
      // so FIFO Make-Up Bank ordering is never corrupted.
      const failedUserIds = new Set<string>();

      for (let weekIndex = 0; weekIndex <= lastWeekIndex; weekIndex++) {
        const ready = isWeekReadyToFinalize(
          pact.startDate,
          weekIndex,
          pact.rulesJson.allowLateGraceProofHours,
          now
        );
        if (!ready) {
          allWeeksReady = false;
          break;
        }

        const weekBounds = getWeekBounds(pact.startDate, weekIndex);
        const billingMonth = weekBounds.endDate.slice(0, 7);

        for (const member of evaluableMembers) {
          if (failedUserIds.has(member.userId)) {
            continue;
          }
          try {
            const finalized = await db.transaction(async (tx) => {
              const existingEval = await tx
                .select({ id: weeklyEvaluations.id })
                .from(weeklyEvaluations)
                .where(
                  and(
                    eq(weeklyEvaluations.pactId, pact.id),
                    eq(weeklyEvaluations.userId, member.userId),
                    eq(weeklyEvaluations.weekIndex, weekIndex)
                  )
                )
                .limit(1);

              if (existingEval.length > 0) {
                return false;
              }

              const memberWorkouts = await tx
                .select()
                .from(workouts)
                .where(
                  and(
                    eq(workouts.pactId, pact.id),
                    eq(workouts.userId, member.userId),
                    eq(workouts.weekIndex, weekIndex)
                  )
                );

              const approvedFreezes = await tx
                .select()
                .from(freezeRequests)
                .where(
                  and(
                    eq(freezeRequests.pactId, pact.id),
                    eq(freezeRequests.userId, member.userId),
                    eq(freezeRequests.status, "approved")
                  )
                );

              const openCredits = await tx
                .select()
                .from(makeUpCredits)
                .where(
                  and(
                    eq(makeUpCredits.pactId, pact.id),
                    eq(makeUpCredits.userId, member.userId),
                    eq(makeUpCredits.status, "open")
                  )
                )
                .orderBy(asc(makeUpCredits.sourceWeekIndex), asc(makeUpCredits.createdAt));

              const reconciled = reconcileWeekWithMakeUps({
                rules: pact.rulesJson,
                penaltyCents: pact.penaltyCents,
                memberTargetWorkouts: member.targetWorkoutsPerWeek,
                weekIndex,
                lastWeekIndex,
                workouts: memberWorkouts,
                approvedFreezes,
                openCredits,
                treatDisputedAsVerified,
              });

              const insertedEval = await tx
                .insert(weeklyEvaluations)
                .values({
                  pactId: pact.id,
                  userId: member.userId,
                  weekIndex,
                  targetWorkouts: reconciled.evaluation.targetWorkouts,
                  completedWorkouts: reconciled.evaluation.completedWorkouts,
                  completedUnits: reconciled.evaluation.completedUnits,
                  missedWorkouts: reconciled.evaluation.missedWorkouts,
                  missedUnits: reconciled.evaluation.missedUnits,
                  penaltyCents:
                    reconciled.evaluation.immediatePenaltyCents +
                    reconciled.makeUp.finalWeekImmediatePenaltyCents,
                  freezeApplied: reconciled.evaluation.freezeApplied,
                  flexApplied: reconciled.evaluation.flexApplied,
                  finalizedAt: now,
                })
                .onConflictDoNothing()
                .returning({ id: weeklyEvaluations.id });

              if (insertedEval.length === 0) {
                return false;
              }

              // Apply FIFO make-up credit resolutions cleanly.
              for (const action of reconciled.makeUp.actions) {
                if (action.action === "mark_made_up") {
                  await tx
                    .update(makeUpCredits)
                    .set({
                      status: "made_up",
                      resolvedWeekIndex: weekIndex,
                      resolvedAt: now,
                    })
                    .where(eq(makeUpCredits.id, action.id));
                } else if (action.action === "mark_expired") {
                  await tx
                    .update(makeUpCredits)
                    .set({
                      status: "expired_penalty",
                      resolvedWeekIndex: weekIndex,
                      resolvedAt: now,
                    })
                    .where(eq(makeUpCredits.id, action.id));
                } else if (action.action === "reduce_open" && action.remainingUnits) {
                  await tx
                    .update(makeUpCredits)
                    .set({ creditUnits: action.remainingUnits })
                    .where(eq(makeUpCredits.id, action.id));

                  const parent = openCredits.find((c) => c.id === action.id);
                  if (parent) {
                    await tx.insert(makeUpCredits).values({
                      pactId: pact.id,
                      userId: member.userId,
                      sourceWeekIndex: parent.sourceWeekIndex,
                      expiresAfterWeekIndex: parent.expiresAfterWeekIndex,
                      creditUnits: action.resolvedUnits,
                      status: "made_up",
                      resolvedWeekIndex: weekIndex,
                      resolvedAt: now,
                    });
                  }
                }
              }

              if (reconciled.makeUp.newOpenSlotUnits > 0) {
                await tx.insert(makeUpCredits).values({
                  pactId: pact.id,
                  userId: member.userId,
                  sourceWeekIndex: weekIndex,
                  expiresAfterWeekIndex: Math.min(
                    lastWeekIndex,
                    weekIndex + pact.rulesJson.makeUpWindowWeeks
                  ),
                  creditUnits: reconciled.makeUp.newOpenSlotUnits,
                  status: "open",
                });
              }

              if (reconciled.totalPenaltyToBookCents > 0) {
                await tx
                  .insert(ledgerEntries)
                  .values({
                    pactId: pact.id,
                    userId: member.userId,
                    type: "weekly_penalty",
                    amountCents: reconciled.totalPenaltyToBookCents,
                    principalAmountCents: reconciled.totalPenaltyToBookCents,
                    feeAmountCents: 0,
                    currency: pact.currency,
                    status: "pending",
                    billingMonth,
                    externalRef: `weekly_penalty:${member.userId}:w${weekIndex}`,
                    metaJson: {
                      weekIndex,
                      missedWorkouts: reconciled.evaluation.missedWorkouts,
                      missedUnits: reconciled.evaluation.missedUnits,
                      billingMonth,
                    },
                  })
                  .onConflictDoNothing();
              }

              await tx.insert(activityEvents).values({
                pactId: pact.id,
                userId: member.userId,
                eventType: "week_finalized",
                payloadJson: {
                  weekIndex,
                  amountCents: reconciled.totalPenaltyToBookCents,
                  currency: pact.currency,
                },
              });

              return true;
            });

            if (finalized) {
              summary.weeksFinalized++;
            }
          } catch (err) {
            hadPactError = true;
            failedUserIds.add(member.userId);
            const msg = err instanceof Error ? err.message : "Weekly eval error";
            summary.errors.push(`eval:${pact.id}:${member.userId}:w${weekIndex}: ${msg}`);
          }
        }
      }

      // CRITICAL [RT-H05]: Never mark a pact completed if any evaluation errored or is missing.
      if (allWeeksReady && !hadPactError && pact.durationWeeks > 0) {
        let allEvaluationsComplete = true;
        if (evaluableMembers.length > 0) {
          const evalRows = await db
            .select({
              userId: weeklyEvaluations.userId,
              weekIndex: weeklyEvaluations.weekIndex,
            })
            .from(weeklyEvaluations)
            .where(
              and(
                eq(weeklyEvaluations.pactId, pact.id),
                inArray(
                  weeklyEvaluations.userId,
                  evaluableMembers.map((m) => m.userId)
                )
              )
            );
          const weeksByUser = new Map<string, Set<number>>();
          for (const row of evalRows) {
            const set = weeksByUser.get(row.userId) ?? new Set<number>();
            set.add(row.weekIndex);
            weeksByUser.set(row.userId, set);
          }
          for (const m of evaluableMembers) {
            const weeks = weeksByUser.get(m.userId);
            if (!weeks) {
              allEvaluationsComplete = false;
              break;
            }
            for (let w = 0; w < pact.durationWeeks; w++) {
              if (!weeks.has(w)) {
                allEvaluationsComplete = false;
                break;
              }
            }
            if (!allEvaluationsComplete) break;
          }
        }

        if (allEvaluationsComplete) {
          const updated = await db
            .update(pacts)
            .set({ status: "completed", completedAt: now, updatedAt: now })
            .where(and(eq(pacts.id, pact.id), eq(pacts.status, "active")))
            .returning({ id: pacts.id });
          if (updated.length > 0) {
            summary.pactsCompleted++;
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // STEP 1B: Commitment Cashback Pass 4-week block evaluation (idempotent)
    // ------------------------------------------------------------------
    const activeCommitmentPasses = await db
      .select()
      .from(commitmentPasses)
      .where(eq(commitmentPasses.status, "active"));

    for (const pass of activeCommitmentPasses) {
      if (!pass.pactId) continue;

      try {
        const evalRows = await db
          .select({
            weekIndex: weeklyEvaluations.weekIndex,
            completedUnits: weeklyEvaluations.completedUnits,
            missedUnits: weeklyEvaluations.missedUnits,
          })
          .from(weeklyEvaluations)
          .where(
            and(
              eq(weeklyEvaluations.pactId, pass.pactId),
              eq(weeklyEvaluations.userId, pass.userId)
            )
          )
          .orderBy(asc(weeklyEvaluations.weekIndex));

        const existingEvents = await db
          .select({ externalRef: commitmentCashbackEvents.externalRef })
          .from(commitmentCashbackEvents)
          .where(eq(commitmentCashbackEvents.commitmentPassId, pass.id));
        const processedRefs = new Set(existingEvents.map((e) => e.externalRef));

        for (let blockIndex = 0; blockIndex < pass.blocksTotal; blockIndex++) {
          const externalRef = `cb_block:${pass.id}:${blockIndex}`;
          if (processedRefs.has(externalRef)) {
            continue;
          }

          const outcome = evaluateCommitmentBlock({
            blockIndex,
            weekEvaluations: evalRows,
            blocksTotal: pass.blocksTotal,
            maxCashbackCents: pass.maxCashbackCents,
            requiredUnitsPerWeek: pass.minWorkoutsPerWeek * 2,
          });

          if (!outcome.ready) {
            // Strict ordering: never evaluate block k+1 before block k is finalized.
            break;
          }

          const txResult = await db.transaction(async (tx) => {
            const eventType = outcome.passed ? "block_passed" : "block_missed";
            const amountCents = outcome.passed
              ? outcome.cashbackDeltaCents
              : outcome.forfeitedDeltaCents;

            const insertedEvent = await tx
              .insert(commitmentCashbackEvents)
              .values({
                commitmentPassId: pass.id,
                userId: pass.userId,
                blockIndex,
                eventType,
                amountCents,
                status: "settled",
                externalRef,
                metaJson: {
                  startWeekIndex: blockIndex * 4,
                  endWeekIndex: blockIndex * 4 + 3,
                  passed: outcome.passed,
                },
              })
              .onConflictDoNothing({
                target: [
                  commitmentCashbackEvents.commitmentPassId,
                  commitmentCashbackEvents.externalRef,
                ],
              })
              .returning({ id: commitmentCashbackEvents.id });

            if (insertedEvent.length === 0) {
              return { evaluated: false, completed: false };
            }

            const [updatedPass] = await tx
              .update(commitmentPasses)
              .set({
                blocksEvaluated: sql`${commitmentPasses.blocksEvaluated} + 1`,
                blocksPassed: outcome.passed
                  ? sql`${commitmentPasses.blocksPassed} + 1`
                  : commitmentPasses.blocksPassed,
                earnedCashbackCents: sql`${commitmentPasses.earnedCashbackCents} + ${outcome.cashbackDeltaCents}`,
                forfeitedCents: sql`${commitmentPasses.forfeitedCents} + ${outcome.forfeitedDeltaCents}`,
                status: sql`CASE WHEN ${commitmentPasses.blocksEvaluated} + 1 >= ${commitmentPasses.blocksTotal} THEN (CASE WHEN ${commitmentPasses.earnedCashbackCents} + ${outcome.cashbackDeltaCents} = 0 THEN 'settled' ELSE 'completed_pending_payout' END) ELSE ${commitmentPasses.status} END`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(commitmentPasses.id, pass.id),
                  eq(commitmentPasses.status, "active")
                )
              )
              .returning({ status: commitmentPasses.status });

            if (!updatedPass) {
              // Roll back event insert if pass transitioned out of active concurrently.
              throw new Error(`Commitment pass ${pass.id} is no longer active.`);
            }

            return {
              evaluated: true,
              completed:
                updatedPass.status === "completed_pending_payout" ||
                updatedPass.status === "settled",
            };
          });

          if (txResult.evaluated) {
            processedRefs.add(externalRef);
            summary.commitmentBlocksEvaluated++;
          }
          if (txResult.completed) {
            summary.commitmentPassesCompleted++;
            break;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Commitment block eval error";
        summary.errors.push(`commitment:${pass.id}: ${msg}`);
      }
    }

    // ------------------------------------------------------------------
    // STEP 2: Monthly LIM billing (stuck-pending recovery + ALL unpaid prior-month penalties [H-07 / RT-H02])
    // ------------------------------------------------------------------
    if (isLimP2pEnabled()) {
      // RT-H02: Re-drive stuck `pending` lim_monthly_charge rows older than 5 minutes BEFORE
      // creating new batches, using their persisted `externalRef` idempotency key outside any DB tx.
      const stuckCutoff = new Date(now.getTime() - 5 * 60 * 1000);
      const stuckPendingCharges = await db
        .select({
          charge: ledgerEntries,
          pact: pacts,
        })
        .from(ledgerEntries)
        .innerJoin(pacts, eq(ledgerEntries.pactId, pacts.id))
        .where(
          and(
            eq(pacts.stakeMode, "locked_in_mode"),
            eq(ledgerEntries.type, "lim_monthly_charge"),
            eq(ledgerEntries.status, "pending"),
            lt(ledgerEntries.updatedAt, stuckCutoff)
          )
        );

      for (const { charge, pact } of stuckPendingCharges) {
        try {
          const billingMonth = charge.billingMonth ?? getBillingMonthUtc(charge.createdAt);
          const entryIds = charge.metaJson?.underlyingEntryIds ?? [];
          const idempotencyKey =
            charge.externalRef ??
            buildLimMonthlyIdempotencyKey(charge.pactId, charge.userId, billingMonth, entryIds);

          const userRows = await db
            .select()
            .from(users)
            .where(eq(users.id, charge.userId))
            .limit(1);
          const user = userRows[0];

          const chargeResult: OffSessionChargeResult =
            charge.amountCents <= 0
              ? {
                  ok: true,
                  paymentIntentId: charge.stripePaymentIntentId ?? "",
                  status: "succeeded",
                  mock: false,
                }
              : user?.stripeCustomerId && user?.stripeDefaultPaymentMethodId && !user.deletedAt
                ? await chargeOffSessionPaymentIntent({
                    customerId: user.stripeCustomerId,
                    paymentMethodId: user.stripeDefaultPaymentMethodId,
                    amountCents: charge.amountCents,
                    currency: pact.currency,
                    idempotencyKey,
                    description: `LOCKDIN LIM Monthly Settlement (${billingMonth}) — ${pact.title}`,
                    metadata: {
                      pactId: pact.id,
                      userId: charge.userId,
                      billingMonth,
                      principalCents: String(charge.principalAmountCents),
                      feeCents: String(charge.feeAmountCents),
                    },
                  })
                : {
                    ok: false,
                    paymentIntentId: charge.stripePaymentIntentId ?? null,
                    failureCode: "missing_payment_method",
                    failureMessage: "No default card on file.",
                    mock: false,
                  };

          const outcome = await commitLimChargeOutcome({
            chargeId: charge.id,
            pact,
            user,
            billingMonth,
            entryIds,
            feeAmountCents: charge.feeAmountCents,
            totalChargeCents: charge.amountCents,
            chargeResult,
            now,
          });
          if (outcome === "settled") summary.limChargesSettled++;
          if (outcome === "grace_period") summary.limChargesGrace++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "LIM recovery error";
          summary.errors.push(`lim_recover:${charge.id}: ${msg}`);
        }
      }

      const currentBillingMonth = getBillingMonthUtc(now);

      const pendingPenaltyRows = await db
        .select({
          entry: ledgerEntries,
          pact: pacts,
        })
        .from(ledgerEntries)
        .innerJoin(pacts, eq(ledgerEntries.pactId, pacts.id))
        .where(
          and(
            eq(pacts.stakeMode, "locked_in_mode"),
            eq(ledgerEntries.type, "weekly_penalty"),
            eq(ledgerEntries.status, "pending")
          )
        );

      const pactById = new Map(pendingPenaltyRows.map((r) => [r.pact.id, r.pact]));
      const groups = groupUnpaidWeeklyPenaltiesByMember(
        pendingPenaltyRows.map((r) => r.entry),
        currentBillingMonth
      );

      for (const group of groups) {
        const pact = pactById.get(group.pactId);
        if (!pact) continue;

        const externalRef = buildLimMonthlyExternalRef(
          group.userId,
          group.billingMonth,
          group.entryIds
        );

        try {
          const existingCharges = await db
            .select()
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.pactId, group.pactId),
                eq(ledgerEntries.userId, group.userId),
                eq(ledgerEntries.type, "lim_monthly_charge"),
                eq(ledgerEntries.billingMonth, group.billingMonth)
              )
            );

          if (existingCharges.some((c) => c.externalRef === externalRef)) {
            continue;
          }

          const alreadyBilledPrincipal = existingCharges
            .filter((c) =>
              c.status === "settled" || c.status === "pending" || c.status === "grace_period"
            )
            .reduce((sum, c) => sum + Math.max(0, c.principalAmountCents), 0);

          const calc = computeLimMonthlyCharge({
            unpaidPrincipalCents: group.principalCents,
            alreadyBilledPrincipalInMonthCents: alreadyBilledPrincipal,
            maxMonthlyPenaltyCents: pact.rulesJson.maxMonthlyPenaltyCents,
            platformFeePct: pact.rulesJson.platformFeePct,
          });

          if (calc.totalChargeCents === 0) {
            await db
              .update(ledgerEntries)
              .set({ status: "settled", updatedAt: now })
              .where(inArray(ledgerEntries.id, group.entryIds));
            summary.limChargesWaivedByCap++;
            continue;
          }

          const userRows = await db
            .select()
            .from(users)
            .where(eq(users.id, group.userId))
            .limit(1);
          const user = userRows[0];

          // Use persisted `externalRef` as the Stripe idempotency key so stuck-pending recovery
          // re-drives the exact same idempotency key without ever double-charging (RT-H02).
          const idempotencyKey = externalRef;

          // Phase 1 outbox (RT-H02): Reserve pending charge row in a short DB tx BEFORE Stripe I/O.
          const pendingCharge = await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(ledgerEntries)
              .values({
                pactId: group.pactId,
                userId: group.userId,
                type: "lim_monthly_charge",
                amountCents: calc.totalChargeCents,
                principalAmountCents: calc.principalAmountCents,
                feeAmountCents: calc.feeAmountCents,
                currency: pact.currency,
                status: "pending",
                billingMonth: group.billingMonth,
                externalRef,
                metaJson: {
                  billingMonth: group.billingMonth,
                  underlyingEntryIds: group.entryIds,
                },
              })
              .onConflictDoNothing()
              .returning({ id: ledgerEntries.id });
            return inserted ?? null;
          });

          if (!pendingCharge) {
            continue;
          }

          // Execute external Stripe charge strictly OUTSIDE any DB transaction (RT-H02).
          const chargeResult: OffSessionChargeResult =
            user?.stripeCustomerId && user?.stripeDefaultPaymentMethodId && !user.deletedAt
              ? await chargeOffSessionPaymentIntent({
                  customerId: user.stripeCustomerId,
                  paymentMethodId: user.stripeDefaultPaymentMethodId,
                  amountCents: calc.totalChargeCents,
                  currency: pact.currency,
                  idempotencyKey,
                  description: `LOCKDIN LIM Monthly Settlement (${group.billingMonth}) — ${pact.title}`,
                  metadata: {
                    pactId: pact.id,
                    userId: group.userId,
                    billingMonth: group.billingMonth,
                    principalCents: String(calc.principalAmountCents),
                    feeCents: String(calc.feeAmountCents),
                  },
                })
              : {
                  ok: false,
                  paymentIntentId: null,
                  failureCode: "missing_payment_method",
                  failureMessage: "No default card on file.",
                  mock: false,
                };

          // Phase 2 outbox (RT-H02): Commit settlement or grace transition in a short DB tx.
          const outcome = await commitLimChargeOutcome({
            chargeId: pendingCharge.id,
            pact,
            user,
            billingMonth: group.billingMonth,
            entryIds: group.entryIds,
            feeAmountCents: calc.feeAmountCents,
            totalChargeCents: calc.totalChargeCents,
            chargeResult,
            now,
          });
          if (outcome === "settled") summary.limChargesSettled++;
          if (outcome === "grace_period") summary.limChargesGrace++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "LIM billing error";
          summary.errors.push(`lim:${group.pactId}:${group.userId}:${group.billingMonth}: ${msg}`);
        }
      }
    }

    // ------------------------------------------------------------------
    // STEP 3: Grace-period expiry -> mark charge + member defaulted
    // ------------------------------------------------------------------
    const overdueCharges = await db
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.type, "lim_monthly_charge"),
          eq(ledgerEntries.status, "grace_period"),
          lte(ledgerEntries.graceDeadlineAt, now)
        )
      );

    for (const charge of overdueCharges) {
      try {
        const transitioned = await db.transaction(async (tx) => {
          const [updated] = await tx
            .update(ledgerEntries)
            .set({ status: "defaulted", updatedAt: now })
            .where(
              and(
                eq(ledgerEntries.id, charge.id),
                eq(ledgerEntries.status, "grace_period")
              )
            )
            .returning({ id: ledgerEntries.id });

          if (!updated) return false;

          const underlyingIds = charge.metaJson?.underlyingEntryIds ?? [];
          if (underlyingIds.length > 0) {
            await tx
              .update(ledgerEntries)
              .set({ status: "defaulted", updatedAt: now })
              .where(inArray(ledgerEntries.id, underlyingIds));
          }

          await tx
            .update(pactMembers)
            .set({ status: "defaulted" })
            .where(
              and(
                eq(pactMembers.pactId, charge.pactId),
                eq(pactMembers.userId, charge.userId)
              )
            );

          await tx.insert(activityEvents).values({
            pactId: charge.pactId,
            userId: charge.userId,
            eventType: "member_defaulted",
            payloadJson: {
              amountCents: charge.amountCents,
              currency: charge.currency,
            },
          });

          return true;
        });

        if (transitioned) {
          summary.defaultsTriggered++;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Default transition error";
        summary.errors.push(`default:${charge.id}: ${msg}`);
      }
    }

    // ------------------------------------------------------------------
    // STEP 4: Release matured 30-day referral commissions
    // ------------------------------------------------------------------
    try {
      summary.referralsReleased = await releaseMaturedReferralCommissions(now);
    } catch (err) {
      summary.errors.push(
        `referrals: ${err instanceof Error ? err.message : "release failed"}`
      );
    }

    // ------------------------------------------------------------------
    // STEP 5: Weekly urgency alerts (within last 24h of active week)
    // ------------------------------------------------------------------
    const currentActivePacts = await db
      .select()
      .from(pacts)
      .where(eq(pacts.status, "active"));

    for (const pact of currentActivePacts) {
      const currentWeek = getCurrentWeekIndex(pact.startDate, now);
      if (currentWeek < 0 || currentWeek >= pact.durationWeeks) continue;

      const bounds = getWeekBounds(pact.startDate, currentWeek);
      const msUntilWeekEnd = bounds.endMsExclusive - now.getTime();
      if (msUntilWeekEnd <= 0 || msUntilWeekEnd > 24 * 60 * 60 * 1000) continue;

      const members = await db
        .select({ member: pactMembers, user: users })
        .from(pactMembers)
        .innerJoin(users, eq(pactMembers.userId, users.id))
        .where(
          and(
            eq(pactMembers.pactId, pact.id),
            eq(pactMembers.status, "active")
          )
        );

      const approvedPactFreezes = await db
        .select({
          userId: freezeRequests.userId,
          weekIndex: freezeRequests.weekIndex,
          durationWeeks: freezeRequests.durationWeeks,
        })
        .from(freezeRequests)
        .where(
          and(
            eq(freezeRequests.pactId, pact.id),
            eq(freezeRequests.status, "approved")
          )
        );
      const frozenUserIds = new Set(
        approvedPactFreezes
          .filter(
            (f) => f.weekIndex <= currentWeek && currentWeek < f.weekIndex + f.durationWeeks
          )
          .map((f) => f.userId)
      );

      for (const { member, user } of members) {
        if (user.deletedAt) continue;
        // RT-N05: Skip urgency notifications when member has an approved freeze/flex covering currentWeek.
        if (frozenUserIds.has(user.id)) continue;

        const dedup = await checkRateLimit(
          `urgency:${pact.id}:${user.id}:w${currentWeek}`,
          1,
          36 * 60 * 60
        );
        if (!dedup.allowed) continue;

        const memberWorkouts = await db
          .select({ creditUnits: workouts.creditUnits })
          .from(workouts)
          .where(
            and(
              eq(workouts.pactId, pact.id),
              eq(workouts.userId, user.id),
              eq(workouts.weekIndex, currentWeek),
              eq(workouts.status, "verified")
            )
          );

        const doneUnits = memberWorkouts.reduce((sum, w) => sum + w.creditUnits, 0);
        if (doneUnits >= member.targetWorkoutsPerWeek * 2) continue;

        await sendWebPushToUser(user.id, {
          title: `LOCKDIN — ${pact.title}`,
          body: `Final 24h in Week ${currentWeek + 1}! Log your remaining workout to protect your streak.`,
          url: `/pacts/${pact.id}`,
          tag: `urgency-${pact.id}-w${currentWeek}`,
        });

        summary.urgencyAlertsSent++;
      }
    }

    // ------------------------------------------------------------------
    // STEP 6: Compact expired rate limits, sessions, OTPs & retention logs (RT-M08)
    // ------------------------------------------------------------------
    try {
      summary.rateLimitsCleaned = await cleanupExpiredRateLimits(now);

      const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const cutoff90d = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      const cutoff3y = new Date(now.getTime() - 3 * 365 * 24 * 60 * 60 * 1000);

      await db.delete(sessions).where(lt(sessions.expiresAt, now));
      await db
        .delete(otpCodes)
        .where(
          or(
            lt(otpCodes.expiresAt, cutoff24h),
            lt(otpCodes.consumedAt, cutoff24h),
            lt(otpCodes.invalidatedAt, cutoff24h)
          )
        );
      await db.delete(smsLogs).where(lt(smsLogs.createdAt, cutoff90d));
      await db.delete(emailLogs).where(lt(emailLogs.createdAt, cutoff3y));
    } catch (err) {
      summary.errors.push(
        `cleanup: ${err instanceof Error ? err.message : "cleanup failed"}`
      );
    }

    summary.ok = summary.errors.length === 0;
    return summary;
  } finally {
    if (lockAcquired) {
      await client.query("SELECT pg_advisory_unlock($1)", [CRON_ADVISORY_LOCK_ID]).catch(() => {});
    }
    client.release();
  }
}
