import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  activityEvents,
  ezSettlements,
  ledgerEntries,
  makeUpCredits,
  pactMembers,
  pacts,
  users,
  weeklyEvaluations,
  workouts,
  type LedgerMetadata,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isLimP2pEnabled } from "@/lib/config";
import { getWeekBounds } from "@/lib/engine/evaluator";
import { calculatePactSettlement, type PactSettlementResult } from "@/lib/engine/payout";
import { isValidUuid } from "@/lib/media-security";
import {
  checkConnectPayoutsEnabled,
  createStripeRefund,
  createStripeTransfer,
} from "@/lib/payments/stripe";
import { handleRouteError, jsonError } from "../../../_lib/http";

const CHARGEBACK_HOLD_DAYS = 14;
const CHARGEBACK_HOLD_MS = CHARGEBACK_HOLD_DAYS * 24 * 60 * 60 * 1000;
const OUTBOX_LEASE_MS = 2 * 60 * 1000;

interface TransferJob {
  ledgerRowId: string;
  userId: string;
  destinationAccountId: string;
  amountCents: number;
  currency: string;
  idempotencyKey: string;
}

interface RefundJob {
  ledgerRowId: string;
  userId: string;
  chargeId: string;
  chargePrincipalCents: number;
  paymentIntentId: string;
  amountCents: number;
  externalRef: string;
  idempotencyKey: string;
}

function sanitizeSettlementForViewer(
  settlement: PactSettlementResult,
  viewerUserId: string
) {
  // CRITICAL [RT-K01]: Never expose peer sick-credit usage or health bonus weight (Art. 9 GDPR).
  return {
    ...settlement,
    members: settlement.members.map((m) =>
      m.userId === viewerUserId
        ? m
        : {
            ...m,
            unusedSickCredits: null,
            healthBonusWeightPct: null,
          }
    ),
  };
}

/**
 * Pact payout & tied-refund execution endpoint ([K-01], [K-02], [M-01], [M-03], [RT-H02], [RT-M09], [RT-M11], [RT-K01]):
 * - Two-phase outbox: NEVER performs Stripe network calls inside a DB transaction.
 * - Blocks payout when disputed LIM charges exist (`409 OPEN_DISPUTES_PENDING`).
 * - Measures 14-day chargeback hold from `max(lastWeekEnd, maxSettledChargeUpdatedAt)`.
 * - Re-verifies live Connect `payouts_enabled` before issuing transfers.
 * - Emits `pact_payout_executed` exactly once per pact even if cron already marked it `"completed"`.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const now = new Date();

    // Phase 1: Short FOR UPDATE transaction to validate invariants & enqueue pending outbox rows.
    const phase1 = await db.transaction(async (tx) => {
      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.id, pactId))
        .for("update")
        .limit(1);

      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Pact not found." };
      }
      const pact = pactRows[0];

      if (pact.status === "recruiting" || pact.status === "cancelled") {
        return {
          error: "INVALID_PACT_STATUS" as const,
          status: 409,
          message: `Cannot execute payout for pact in status "${pact.status}".`,
        };
      }

      const members = await tx
        .select()
        .from(pactMembers)
        .where(eq(pactMembers.pactId, pactId));

      const callerMember = members.find((m) => m.userId === user.id);
      if (!callerMember) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only pact members can execute settlement payouts.",
        };
      }

      // CRITICAL [K-02]: Gate LIM money-pot settlement behind ENABLE_LIM_P2P_POTS.
      if (pact.stakeMode === "locked_in_mode" && !isLimP2pEnabled()) {
        return {
          error: "LIM_DISABLED" as const,
          status: 403,
          message: "Locked-In Mode (LIM) payouts are disabled pending regulatory clearance.",
        };
      }

      const [evalRows, makeUpRows, ledgerRows, workoutRows, ezRows] = await Promise.all([
        tx.select().from(weeklyEvaluations).where(eq(weeklyEvaluations.pactId, pactId)),
        tx.select().from(makeUpCredits).where(eq(makeUpCredits.pactId, pactId)),
        tx.select().from(ledgerEntries).where(eq(ledgerEntries.pactId, pactId)),
        tx
          .select({
            userId: workouts.userId,
            status: workouts.status,
            metricsJson: workouts.metricsJson,
          })
          .from(workouts)
          .where(eq(workouts.pactId, pactId)),
        tx.select().from(ezSettlements).where(eq(ezSettlements.pactId, pactId)),
      ]);

      // Verify all weeks finalized for every active/signed member (forbids early forced payout).
      const evaluableMembers = members.filter(
        (m) => m.status === "active" || m.status === "signed"
      );
      for (const m of evaluableMembers) {
        const finalizedWeeks = new Set(
          evalRows.filter((e) => e.userId === m.userId).map((e) => e.weekIndex)
        );
        for (let w = 0; w < pact.durationWeeks; w++) {
          if (!finalizedWeeks.has(w)) {
            return {
              error: "WEEKS_NOT_FINALIZED" as const,
              status: 409,
              message:
                "All pact weeks must be finalized before payout. Early forced payouts are forbidden.",
            };
          }
        }
      }

      if (pact.stakeMode === "locked_in_mode") {
        // CRITICAL [RT-M09]: Block settlement while any LIM charge is actively disputed.
        const openDisputedCharges = ledgerRows.filter(
          (l) => l.type === "lim_monthly_charge" && l.status === "disputed"
        );
        if (openDisputedCharges.length > 0) {
          return {
            error: "OPEN_DISPUTES_PENDING" as const,
            status: 409,
            message:
              "Payout cannot proceed while one or more LIM charges have an open dispute.",
          };
        }

        const hasOpenPenalties = ledgerRows.some(
          (l) => l.type === "weekly_penalty" && l.status === "pending"
        );
        const hasGraceCharges = ledgerRows.some(
          (l) => l.type === "lim_monthly_charge" && l.status === "grace_period"
        );
        if (hasOpenPenalties || hasGraceCharges) {
          return {
            error: "LIM_CHARGES_UNSETTLED" as const,
            status: 409,
            message:
              "All prior LIM charges and grace periods must settle before final payout.",
          };
        }

        // CRITICAL [RT-M09]: 14-day chargeback hold starts from the later of pact end or latest settled charge.
        const lastWeekBounds = getWeekBounds(
          pact.startDate,
          Math.max(0, pact.durationWeeks - 1)
        );
        let maxSettledChargeUpdatedAtMs = 0;
        for (const l of ledgerRows) {
          if (l.type === "lim_monthly_charge" && l.status === "settled") {
            const ts = (l.updatedAt ?? l.createdAt).getTime();
            if (ts > maxSettledChargeUpdatedAtMs) {
              maxSettledChargeUpdatedAtMs = ts;
            }
          }
        }
        const holdEndsAtMs =
          Math.max(lastWeekBounds.endMsExclusive, maxSettledChargeUpdatedAtMs) +
          CHARGEBACK_HOLD_MS;
        if (now.getTime() < holdEndsAtMs) {
          return {
            error: "CHARGEBACK_HOLD_ACTIVE" as const,
            status: 409,
            message: `14-day chargeback hold is active until ${new Date(holdEndsAtMs).toISOString()}.`,
            holdEndsAt: new Date(holdEndsAtMs).toISOString(),
          };
        }
      }

      const volumeByUserKg: Record<string, number> = {};
      for (const w of workoutRows) {
        if (w.status === "verified" && typeof w.metricsJson?.totalVolumeKg === "number") {
          volumeByUserKg[w.userId] =
            (volumeByUserKg[w.userId] ?? 0) + w.metricsJson.totalVolumeKg;
        }
      }

      const settlement = calculatePactSettlement({
        pact,
        members,
        evaluations: evalRows,
        makeUpSlots: makeUpRows,
        ledgerEntries: ledgerRows,
        ezSettlements: ezRows,
        volumeByUserKg,
      });

      const transferJobs: TransferJob[] = [];
      const refundJobs: RefundJob[] = [];
      const newlyEnqueuedIds: string[] = [];

      if (pact.stakeMode === "locked_in_mode") {
        // Branch 1 [M-03]: All eligible members tied -> enqueue pending pro-rata Stripe refund rows.
        if (settlement.allTiedRefund && settlement.refunds.length > 0) {
          const existingRefundByRef = new Map(
            ledgerRows
              .filter(
                (l) => l.type === "refund" && l.externalRef?.startsWith(`tie_refund:${pactId}:`)
              )
              .map((l) => [l.externalRef as string, l])
          );

          // Re-enqueue any failed or stale pending tie-refund rows first.
          for (const existing of existingRefundByRef.values()) {
            if (existing.status === "settled") continue;
            if (
              existing.status === "pending" &&
              now.getTime() - existing.updatedAt.getTime() < OUTBOX_LEASE_MS
            ) {
              return {
                error: "PAYOUT_IN_PROGRESS" as const,
                status: 409,
                message: "A tie-refund settlement is currently in progress.",
              };
            }
            if (!existing.stripePaymentIntentId) continue;

            const matchedCharge = ledgerRows.find(
              (c) =>
                c.type === "lim_monthly_charge" &&
                c.stripePaymentIntentId === existing.stripePaymentIntentId
            );
            if (!matchedCharge) continue;

            await tx
              .update(ledgerEntries)
              .set({ status: "pending", updatedAt: now })
              .where(eq(ledgerEntries.id, existing.id));

            refundJobs.push({
              ledgerRowId: existing.id,
              userId: existing.userId,
              chargeId: matchedCharge.id,
              chargePrincipalCents: matchedCharge.principalAmountCents,
              paymentIntentId: existing.stripePaymentIntentId,
              amountCents: existing.principalAmountCents,
              externalRef: existing.externalRef as string,
              idempotencyKey: `tie_refund_tx_${existing.id}`,
            });
          }

          // Compute already refunded/disputed principal per paymentIntent (including settled & pending tie-refunds).
          const refundedByPi = new Map<string, number>();
          for (const row of ledgerRows) {
            if (!row.stripePaymentIntentId) continue;
            if (
              (row.type === "refund" || row.type === "dispute_clawback") &&
              (row.status === "settled" ||
                (row.type === "refund" &&
                  row.status === "pending" &&
                  row.externalRef?.startsWith(`tie_refund:${pactId}:`)))
            ) {
              refundedByPi.set(
                row.stripePaymentIntentId,
                (refundedByPi.get(row.stripePaymentIntentId) ?? 0) +
                  Math.max(0, Math.trunc(row.principalAmountCents))
              );
            }
          }

          for (const refund of settlement.refunds) {
            if (refund.amountCents <= 0) continue;
            let remainingToRefund = refund.amountCents;

            // Account for any already-pending tie-refunds for this user.
            for (const job of refundJobs) {
              if (job.userId === refund.userId) {
                remainingToRefund -= job.amountCents;
              }
            }

            const userCharges = ledgerRows.filter(
              (l) =>
                l.userId === refund.userId &&
                l.type === "lim_monthly_charge" &&
                l.status === "settled" &&
                Boolean(l.stripePaymentIntentId) &&
                l.principalAmountCents > 0
            );

            for (const charge of userCharges) {
              if (remainingToRefund <= 0) break;
              const pi = charge.stripePaymentIntentId as string;
              const ref = `tie_refund:${pactId}:${charge.id}`;
              if (existingRefundByRef.has(ref)) continue;

              const remainingPrincipal = Math.max(
                0,
                charge.principalAmountCents - (refundedByPi.get(pi) ?? 0)
              );
              const chunkCents = Math.min(remainingToRefund, remainingPrincipal);
              if (chunkCents <= 0) continue;

              const inserted = await tx
                .insert(ledgerEntries)
                .values({
                  pactId,
                  userId: refund.userId,
                  type: "refund",
                  amountCents: chunkCents,
                  principalAmountCents: chunkCents,
                  feeAmountCents: 0,
                  currency: pact.currency,
                  status: "pending",
                  stripePaymentIntentId: pi,
                  externalRef: ref,
                  metaJson: {
                    note: "All-tied pro-rata refund",
                  },
                })
                .onConflictDoNothing()
                .returning({ id: ledgerEntries.id });

              if (inserted.length > 0) {
                refundedByPi.set(pi, (refundedByPi.get(pi) ?? 0) + chunkCents);
                remainingToRefund -= chunkCents;
                refundJobs.push({
                  ledgerRowId: inserted[0].id,
                  userId: refund.userId,
                  chargeId: charge.id,
                  chargePrincipalCents: charge.principalAmountCents,
                  paymentIntentId: pi,
                  amountCents: chunkCents,
                  externalRef: ref,
                  idempotencyKey: `tie_refund_tx_${inserted[0].id}`,
                });
              }
            }
          }
        } else if (pact.payoutRule !== "charity") {
          // Branch 2: Standard LIM winner payouts — enqueue pending rows protected by partial UNIQUE (pact_id, user_id).
          const existingPayoutByUser = new Map(
            ledgerRows.filter((l) => l.type === "payout").map((l) => [l.userId, l])
          );

          const toEnqueue: Array<{
            userId: string;
            amountCents: number;
            existingRow?: typeof ledgerEntries.$inferSelect;
          }> = [];

          // Check existing failed/pending rows first.
          for (const existing of existingPayoutByUser.values()) {
            if (existing.status === "settled") continue;
            if (
              existing.status === "pending" &&
              now.getTime() - existing.updatedAt.getTime() < OUTBOX_LEASE_MS
            ) {
              return {
                error: "PAYOUT_IN_PROGRESS" as const,
                status: 409,
                message: "A payout execution is currently in progress.",
              };
            }
            const recalculated = settlement.payouts.find((p) => p.userId === existing.userId);
            const targetAmount =
              existing.status === "pending"
                ? existing.amountCents
                : recalculated?.amountCents ?? 0;
            if (targetAmount > 0) {
              toEnqueue.push({
                userId: existing.userId,
                amountCents: targetAmount,
                existingRow: existing,
              });
            }
          }

          for (const payout of settlement.payouts) {
            if (payout.amountCents > 0 && !existingPayoutByUser.has(payout.userId)) {
              toEnqueue.push({ userId: payout.userId, amountCents: payout.amountCents });
            }
          }

          if (toEnqueue.length > 0) {
            const winnerRows = await tx
              .select({
                id: users.id,
                stripeConnectAccountId: users.stripeConnectAccountId,
                stripeConnectPayoutsEnabled: users.stripeConnectPayoutsEnabled,
              })
              .from(users)
              .where(inArray(users.id, toEnqueue.map((p) => p.userId)));

            const winnerById = new Map(winnerRows.map((w) => [w.id, w]));

            for (const item of toEnqueue) {
              const winner = winnerById.get(item.userId);
              if (
                !winner?.stripeConnectAccountId ||
                !winner.stripeConnectPayoutsEnabled
              ) {
                return {
                  error: "WINNER_CONNECT_NOT_READY" as const,
                  status: 400,
                  message:
                    "Every winning member must complete Stripe Connect onboarding with payouts enabled before payout.",
                };
              }
            }

            for (const item of toEnqueue) {
              const winner = winnerById.get(item.userId)!;
              let ledgerRowId: string;

              if (item.existingRow) {
                await tx
                  .update(ledgerEntries)
                  .set({
                    amountCents: item.amountCents,
                    principalAmountCents: item.amountCents,
                    status: "pending",
                    updatedAt: now,
                  })
                  .where(eq(ledgerEntries.id, item.existingRow.id));
                ledgerRowId = item.existingRow.id;
                // Only revert rows newly created or re-enqueued from "failed" in this request ([RT-K03-C]).
                if (item.existingRow.status === "failed") {
                  newlyEnqueuedIds.push(ledgerRowId);
                }
              } else {
                const externalRef = `lim_payout:${pactId}:${item.userId}`;
                const inserted = await tx
                  .insert(ledgerEntries)
                  .values({
                    pactId,
                    userId: item.userId,
                    type: "payout",
                    amountCents: item.amountCents,
                    principalAmountCents: item.amountCents,
                    feeAmountCents: 0,
                    currency: pact.currency,
                    status: "pending",
                    externalRef,
                    metaJson: {},
                  })
                  .onConflictDoNothing()
                  .returning({ id: ledgerEntries.id });

                if (inserted.length === 0) continue;
                ledgerRowId = inserted[0].id;
                newlyEnqueuedIds.push(ledgerRowId);
              }

              transferJobs.push({
                ledgerRowId,
                userId: item.userId,
                destinationAccountId: winner.stripeConnectAccountId as string,
                amountCents: item.amountCents,
                currency: pact.currency,
                idempotencyKey: `payout_tx_${ledgerRowId}`,
              });
            }
          }
        }
      }

      const hasExternalJobs = transferJobs.length > 0 || refundJobs.length > 0;
      let transitionedToCompleted = false;

      if (!hasExternalJobs) {
        const hasUnsettledOutbox = ledgerRows.some(
          (l) =>
            (l.type === "payout" ||
              (l.type === "refund" && l.externalRef?.startsWith(`tie_refund:${pactId}:`))) &&
            (l.status === "pending" || l.status === "failed")
        );
        if (!hasUnsettledOutbox) {
          if (pact.status !== "completed") {
            await tx
              .update(pacts)
              .set({ status: "completed", completedAt: now, updatedAt: now })
              .where(eq(pacts.id, pactId));
            transitionedToCompleted = true;
          }

          const existingEvent = await tx
            .select({ id: activityEvents.id })
            .from(activityEvents)
            .where(
              and(
                eq(activityEvents.pactId, pactId),
                eq(activityEvents.eventType, "pact_payout_executed")
              )
            )
            .limit(1);

          if (existingEvent.length === 0) {
            await tx.insert(activityEvents).values({
              pactId,
              userId: user.id,
              eventType: "pact_payout_executed",
              payloadJson: {
                status: "completed",
                amountCents: settlement.distributablePotCents,
                currency: pact.currency,
              },
            });
          }
        }
      }

      return {
        ok: true as const,
        pactStatus: transitionedToCompleted ? "completed" : pact.status,
        currency: pact.currency,
        settlement,
        transferJobs,
        refundJobs,
        newlyEnqueuedIds,
      };
    });

    if ("error" in phase1 && phase1.error) {
      return jsonError(phase1.error, phase1.status, phase1.message, {
        ...("holdEndsAt" in phase1 ? { holdEndsAt: phase1.holdEndsAt } : {}),
      });
    }

    const executedTransfers: Array<{ userId: string; amountCents: number; ref: string }> = [];
    const executedRefunds: Array<{ userId: string; amountCents: number; ref: string }> = [];
    const failedJobs: Array<{ type: "payout" | "refund"; ledgerRowId: string; reason: string }> = [];

    // Phase 2: Execute external Stripe calls strictly OUTSIDE DB transactions ([RT-H02]).
    if (phase1.transferJobs.length > 0) {
      // Live Connect check for ALL winning accounts before sending any transfer ([RT-M09]).
      const notReadyUserIds: string[] = [];
      for (const job of phase1.transferJobs) {
        try {
          const live = await checkConnectPayoutsEnabled(job.destinationAccountId);
          if (!live.payoutsEnabled) {
            notReadyUserIds.push(job.userId);
          }
        } catch {
          notReadyUserIds.push(job.userId);
        }
      }

      if (notReadyUserIds.length > 0) {
        const failAt = new Date();
        await db.transaction(async (tx) => {
          // NEVER clobber pre-existing stale "pending" rows from an earlier crash ([RT-K03-C]).
          if (phase1.newlyEnqueuedIds.length > 0) {
            await tx
              .update(ledgerEntries)
              .set({
                status: "failed",
                metaJson: {
                  failureCode: "WINNER_CONNECT_NOT_READY",
                  note: "Live Connect payouts_enabled verification failed before transfer.",
                },
                updatedAt: failAt,
              })
              .where(
                and(
                  inArray(ledgerEntries.id, phase1.newlyEnqueuedIds),
                  eq(ledgerEntries.status, "pending")
                )
              );
          }
          await tx
            .update(users)
            .set({ stripeConnectPayoutsEnabled: false, updatedAt: failAt })
            .where(inArray(users.id, notReadyUserIds));
        });

        return jsonError(
          "WINNER_CONNECT_NOT_READY",
          400,
          "One or more winning members do not currently have Stripe Connect payouts enabled."
        );
      }

      for (const job of phase1.transferJobs) {
        try {
          const transfer = await createStripeTransfer({
            destinationAccountId: job.destinationAccountId,
            amountCents: job.amountCents,
            currency: job.currency,
            idempotencyKey: job.idempotencyKey,
            metadata: {
              pactId,
              userId: job.userId,
            },
          });

          await db
            .update(ledgerEntries)
            .set({
              status: "settled",
              stripeTransferId: transfer.transferId,
              metaJson: { mockPayment: transfer.mock },
              updatedAt: new Date(),
            })
            .where(eq(ledgerEntries.id, job.ledgerRowId));

          executedTransfers.push({
            userId: job.userId,
            amountCents: job.amountCents,
            ref: transfer.transferId,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : "Stripe transfer failed.";
          await db
            .update(ledgerEntries)
            .set({
              status: "failed",
              metaJson: { failureCode: "TRANSFER_FAILED", note: reason.slice(0, 240) },
              updatedAt: new Date(),
            })
            .where(eq(ledgerEntries.id, job.ledgerRowId));
          failedJobs.push({ type: "payout", ledgerRowId: job.ledgerRowId, reason });
        }
      }
    }

    if (phase1.refundJobs.length > 0) {
      for (const job of phase1.refundJobs) {
        try {
          const stripeRefund = await createStripeRefund({
            paymentIntentId: job.paymentIntentId,
            amountCents: job.amountCents,
            idempotencyKey: job.idempotencyKey,
            reason: "requested_by_customer",
            metadata: {
              externalRef: job.externalRef,
              ledgerRowId: job.ledgerRowId,
            },
          });

          const settledAt = new Date();
          await db.transaction(async (tx) => {
            await tx
              .update(ledgerEntries)
              .set({
                status: "settled",
                metaJson: {
                  refundId: stripeRefund.refundId,
                  stripeRefundId: stripeRefund.refundId,
                  note: "All-tied pro-rata refund",
                  mockPayment: stripeRefund.mock,
                } as LedgerMetadata,
                updatedAt: settledAt,
              })
              .where(eq(ledgerEntries.id, job.ledgerRowId));

            const piAdjustments = await tx
              .select({ principalAmountCents: ledgerEntries.principalAmountCents })
              .from(ledgerEntries)
              .where(
                and(
                  eq(ledgerEntries.pactId, pactId),
                  eq(ledgerEntries.stripePaymentIntentId, job.paymentIntentId),
                  inArray(ledgerEntries.type, ["refund", "dispute_clawback"]),
                  eq(ledgerEntries.status, "settled")
                )
              );

            const totalRefunded = piAdjustments.reduce(
              (sum, row) => sum + Math.max(0, Math.trunc(row.principalAmountCents)),
              0
            );
            if (totalRefunded >= job.chargePrincipalCents) {
              await tx
                .update(ledgerEntries)
                .set({ status: "refunded", updatedAt: settledAt })
                .where(
                  and(
                    eq(ledgerEntries.id, job.chargeId),
                    eq(ledgerEntries.status, "settled")
                  )
                );
            }
          });

          executedRefunds.push({
            userId: job.userId,
            amountCents: job.amountCents,
            ref: stripeRefund.refundId,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : "Stripe refund failed.";
          await db
            .update(ledgerEntries)
            .set({
              status: "failed",
              metaJson: { failureCode: "REFUND_FAILED", note: reason.slice(0, 240) },
              updatedAt: new Date(),
            })
            .where(eq(ledgerEntries.id, job.ledgerRowId));
          failedJobs.push({ type: "refund", ledgerRowId: job.ledgerRowId, reason });
        }
      }
    }

    // Phase 3: Transition pact to completed & emit payout event exactly once if all jobs succeeded ([RT-M11]).
    if (failedJobs.length > 0) {
      return jsonError(
        "PAYOUT_PARTIAL_FAILURE",
        502,
        "One or more Stripe transfers/refunds failed. Retry payout to resume unsettled entries.",
        { executedTransfers, executedRefunds, failedJobs }
      );
    }

    if (phase1.transferJobs.length > 0 || phase1.refundJobs.length > 0) {
      const doneAt = new Date();
      await db.transaction(async (tx) => {
        const [lockedPact] = await tx
          .select({ status: pacts.status })
          .from(pacts)
          .where(eq(pacts.id, pactId))
          .for("update")
          .limit(1);

        if (!lockedPact) return;

        const remaining = await tx
          .select({
            id: ledgerEntries.id,
            type: ledgerEntries.type,
            externalRef: ledgerEntries.externalRef,
            status: ledgerEntries.status,
          })
          .from(ledgerEntries)
          .where(eq(ledgerEntries.pactId, pactId));

        const hasUnsettled = remaining.some(
          (l) =>
            (l.type === "payout" ||
              (l.type === "refund" && l.externalRef?.startsWith(`tie_refund:${pactId}:`))) &&
            (l.status === "pending" || l.status === "failed")
        );

        if (!hasUnsettled) {
          if (lockedPact.status !== "completed") {
            await tx
              .update(pacts)
              .set({ status: "completed", completedAt: doneAt, updatedAt: doneAt })
              .where(eq(pacts.id, pactId));
          }

          const existingEvent = await tx
            .select({ id: activityEvents.id })
            .from(activityEvents)
            .where(
              and(
                eq(activityEvents.pactId, pactId),
                eq(activityEvents.eventType, "pact_payout_executed")
              )
            )
            .limit(1);

          if (existingEvent.length === 0) {
            await tx.insert(activityEvents).values({
              pactId,
              userId: user.id,
              eventType: "pact_payout_executed",
              payloadJson: {
                status: "completed",
                amountCents: phase1.settlement.distributablePotCents,
                currency: phase1.currency,
              },
            });
          }
        }
      });
    }

    return NextResponse.json({
      ok: true,
      settlement: sanitizeSettlementForViewer(phase1.settlement, user.id),
      executedTransfers,
      executedRefunds,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
