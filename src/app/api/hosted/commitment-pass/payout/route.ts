import { and, desc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";
import { db } from "@/db";
import { commitmentCashbackEvents, commitmentPasses } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getConfig, isHostedMode, type AppConfig } from "@/lib/config";
import { createStripeRefund, getStripeClient, shouldUseMockStripe } from "@/lib/payments/stripe";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const OUTBOX_LEASE_MS = 2 * 60 * 1000;
const STRIPE_REFUND_WINDOW_MS = 180 * 24 * 60 * 60 * 1000;

type CashbackPayoutMethod =
  | "stripe_refund"
  | "manual_sepa_mor_credit_note"
  | "mock_refund";

const payoutSchema = z.object({
  commitmentPassId: z.string().uuid(),
});

function resolvePlannedPayoutMethod(
  pass: typeof commitmentPasses.$inferSelect,
  cfg: AppConfig,
  now: Date
): CashbackPayoutMethod {
  const withinStripeRefundWindow =
    now.getTime() - pass.startsAt.getTime() <= STRIPE_REFUND_WINDOW_MS;
  const canUseStripeRefund =
    pass.provider === "stripe_managed" &&
    Boolean(pass.externalPaymentId && pass.externalPaymentId.startsWith("pi_")) &&
    withinStripeRefundWindow;

  if (canUseStripeRefund) {
    return "stripe_refund";
  }
  if (
    !(cfg.isProduction && cfg.appMode === "hosted") &&
    (pass.provider === "mock" || cfg.morProvider === "mock" || !cfg.isProduction)
  ) {
    return "mock_refund";
  }
  return "manual_sepa_mor_credit_note";
}

function getEventPayoutMethod(
  ev: typeof commitmentCashbackEvents.$inferSelect
): CashbackPayoutMethod | null {
  const raw = (ev.metaJson as Record<string, unknown> | null)?.payoutMethod;
  if (
    raw === "stripe_refund" ||
    raw === "manual_sepa_mor_credit_note" ||
    raw === "mock_refund"
  ) {
    return raw;
  }
  return null;
}

function getEventLeaseTimeMs(ev: typeof commitmentCashbackEvents.$inferSelect): number {
  const raw = (ev.metaJson as Record<string, unknown> | null)?.leaseAttemptedAt;
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return ev.createdAt.getTime();
}

async function findExistingStripeRefundByExternalRef(
  paymentIntentId: string,
  externalRef: string
): Promise<Stripe.Refund | null> {
  const stripe = getStripeClient();
  let startingAfter: string | undefined;
  for (let page = 0; page < 50; page++) {
    const list = await stripe.refunds.list({
      payment_intent: paymentIntentId,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const matched = list.data.find((r) => r.metadata?.externalRef === externalRef);
    if (matched) {
      return matched;
    }
    if (!list.has_more || list.data.length === 0) {
      return null;
    }
    startingAfter = list.data[list.data.length - 1].id;
  }
  return null;
}

/**
 * Two-phase outbox cashback payout endpoint:
 * - Phase 1 (FOR UPDATE transaction): verifies ownership, eligibility (including cancelled passes
 *   with positive earned balance and existing passes when new sales are paused), records explicit
 *   `payoutMethod` immediately, separates `pendingManualTotal` from automated leases so Blocks
 *   2..13 queue cleanly without duplicating Block 1, and preserves original `payoutMethod` on retry.
 * - Phase 2 (strictly outside DB tx): issues same-customer refund via Stripe (checking existing
 *   Stripe refunds first on stale retries), records mock refund only outside hosted production,
 *   or keeps manual SEPA / MoR credit note pending.
 * - Phase 3 (short DB tx with CAS WHERE status = 'pending'): marks event settled, increments
 *   refundedCashbackCents atomically, and transitions non-cancelled completed passes to "settled".
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`commitment-payout:${user.id}:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    // Keep hosted-mode guard, but never block claiming ALREADY-EARNED cashback if new sales are paused (MITTEL-06).
    if (!isHostedMode()) {
      return jsonError(
        "COMMITMENT_PASS_DISABLED",
        403,
        "Commitment Cashback Pass payouts are disabled."
      );
    }

    const body = await parseJsonBody(request, payoutSchema);
    if (!body.ok) return body.response;

    const { commitmentPassId } = body.data;
    const now = new Date();
    const cfg = getConfig();

    // Phase 1: Atomic lock & pending outbox event reservation.
    const phase1 = await db.transaction(async (tx) => {
      const [pass] = await tx
        .select()
        .from(commitmentPasses)
        .where(eq(commitmentPasses.id, commitmentPassId))
        .for("update")
        .limit(1);

      if (!pass) {
        return {
          error: "NOT_FOUND" as const,
          status: 404,
          message: "Commitment pass not found.",
        };
      }

      if (pass.userId !== user.id) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "You can only request payouts for your own commitment pass.",
        };
      }

      // Allow claiming already-earned positive balance even if the pass was cancelled (MITTEL-06).
      const eligibleStatus =
        pass.status === "completed_pending_payout" ||
        pass.status === "cancelled" ||
        (pass.status === "active" && pass.payoutCadence === "monthly_blocks");

      if (!eligibleStatus) {
        return {
          error: "NO_CASHBACK_DUE" as const,
          status: 409,
          message: `Commitment pass in status "${pass.status}" (${pass.payoutCadence}) is not currently eligible for cashback payout.`,
        };
      }

      const existingPayoutEvents = await tx
        .select()
        .from(commitmentCashbackEvents)
        .where(
          and(
            eq(commitmentCashbackEvents.commitmentPassId, pass.id),
            eq(commitmentCashbackEvents.eventType, "cashback_payout")
          )
        )
        .orderBy(desc(commitmentCashbackEvents.createdAt));

      // Separate queued manual payouts from active automated outbox leases (HOCH-06).
      const pendingManualTotal = existingPayoutEvents.reduce((sum, ev) => {
        if (
          ev.status === "pending" &&
          getEventPayoutMethod(ev) === "manual_sepa_mor_credit_note"
        ) {
          return sum + Math.max(0, Math.trunc(ev.amountCents));
        }
        return sum;
      }, 0);

      const remainingEarned = Math.max(
        0,
        pass.earnedCashbackCents - pass.refundedCashbackCents - pendingManualTotal
      );
      const remainingCap = Math.max(
        0,
        pass.maxCashbackCents - pass.refundedCashbackCents - pendingManualTotal
      );
      const claimableCents = Math.min(remainingEarned, remainingCap);

      const automatedPendingEvents = existingPayoutEvents.filter(
        (ev) =>
          ev.status === "pending" &&
          getEventPayoutMethod(ev) !== "manual_sepa_mor_credit_note"
      );

      const activeAutomatedPending = automatedPendingEvents.find(
        (ev) => now.getTime() - getEventLeaseTimeMs(ev) < OUTBOX_LEASE_MS
      );

      if (activeAutomatedPending) {
        return {
          error: "NO_CASHBACK_DUE" as const,
          status: 409,
          message: "A cashback payout is already pending processing. Please retry shortly.",
        };
      }

      // Reuse a stale automated pending row (> 2 min old); manual pending rows are NEVER hijacked (HOCH-06).
      const staleAutomatedPending = automatedPendingEvents[0];
      if (staleAutomatedPending) {
        const safeAmount = Math.min(staleAutomatedPending.amountCents, claimableCents);
        if (safeAmount <= 0) {
          return {
            error: "NO_CASHBACK_DUE" as const,
            status: 409,
            message: "No earned cashback is currently due for payout.",
          };
        }

        const lockedPayoutMethod =
          getEventPayoutMethod(staleAutomatedPending) ??
          resolvePlannedPayoutMethod(pass, cfg, now);
        const updatedMeta: Record<string, unknown> = {
          ...((staleAutomatedPending.metaJson ?? {}) as Record<string, unknown>),
          payoutMethod: lockedPayoutMethod,
          leaseAttemptedAt: now.toISOString(),
        };

        await tx
          .update(commitmentCashbackEvents)
          .set({ metaJson: updatedMeta })
          .where(eq(commitmentCashbackEvents.id, staleAutomatedPending.id));

        return {
          ok: true as const,
          pass,
          eventId: staleAutomatedPending.id,
          externalRef: staleAutomatedPending.externalRef,
          amountCents: safeAmount,
          payoutMethod: lockedPayoutMethod,
          isRetry: true,
          prevMeta: updatedMeta,
        };
      }

      if (claimableCents <= 0) {
        return {
          error: "NO_CASHBACK_DUE" as const,
          status: 409,
          message: "No earned cashback is currently due for payout.",
        };
      }

      const maxSeq = existingPayoutEvents.reduce((max, ev) => {
        const seqVal = Number((ev.metaJson as Record<string, unknown> | null)?.seq ?? 0);
        return Number.isFinite(seqVal) ? Math.max(max, Math.trunc(seqVal)) : max;
      }, existingPayoutEvents.length);
      const nextSeq = maxSeq + 1;
      const externalRef = `cb_payout:${pass.id}:${nextSeq}`;
      const payoutMethod = resolvePlannedPayoutMethod(pass, cfg, now);

      const metaJson: Record<string, unknown> = {
        seq: nextSeq,
        provider: pass.provider,
        payoutCadence: pass.payoutCadence,
        payoutMethod,
        requestedAt: now.toISOString(),
        leaseAttemptedAt: now.toISOString(),
        ...(payoutMethod === "manual_sepa_mor_credit_note"
          ? {
              refundRef: `manual_credit:${externalRef}`,
              manualActionRequired: true,
            }
          : {}),
      };

      const [inserted] = await tx
        .insert(commitmentCashbackEvents)
        .values({
          commitmentPassId: pass.id,
          userId: user.id,
          blockIndex: Math.max(0, pass.blocksEvaluated),
          eventType: "cashback_payout",
          amountCents: claimableCents,
          status: "pending",
          externalRef,
          metaJson,
        })
        .returning({ id: commitmentCashbackEvents.id });

      return {
        ok: true as const,
        pass,
        eventId: inserted.id,
        externalRef,
        amountCents: claimableCents,
        payoutMethod,
        isRetry: false,
        prevMeta: metaJson,
      };
    });

    if ("error" in phase1 && phase1.error) {
      return jsonError(phase1.error, phase1.status, phase1.message);
    }

    const { pass, eventId, externalRef, amountCents, payoutMethod, isRetry, prevMeta } = phase1;

    // Phase 2: External refund / payout strictly outside DB transactions.
    let refundRef: string;
    let mock = false;

    if (payoutMethod === "stripe_refund") {
      try {
        const paymentIntentId = pass.externalPaymentId;
        if (!paymentIntentId || !paymentIntentId.startsWith("pi_")) {
          throw new Error("Stripe PaymentIntent ID is missing for stripe_refund payout.");
        }

        // On stale retries, inspect Stripe Refunds API first to settle in place without issuing a duplicate refund (HOCH-06).
        let existingRefund: Stripe.Refund | null = null;
        if (isRetry && !shouldUseMockStripe()) {
          existingRefund = await findExistingStripeRefundByExternalRef(
            paymentIntentId,
            externalRef
          );
        }

        if (existingRefund) {
          if (existingRefund.status === "failed" || existingRefund.status === "canceled") {
            throw new Error(
              `Existing Stripe refund ${existingRefund.id} returned status "${existingRefund.status}".`
            );
          }
          refundRef = existingRefund.id;
          mock = false;
        } else {
          const withinStripeRefundWindow =
            now.getTime() - pass.startsAt.getTime() <= STRIPE_REFUND_WINDOW_MS;
          if (!withinStripeRefundWindow) {
            throw new Error(
              "Stripe refund window expired before retry; refusing to downgrade to manual SEPA."
            );
          }

          const res = await createStripeRefund({
            paymentIntentId,
            amountCents,
            idempotencyKey: externalRef,
            reason: "requested_by_customer",
            metadata: {
              commitmentPassId: pass.id,
              cashbackEventId: eventId,
              externalRef,
            },
          });

          if (res.status === "failed" || res.status === "canceled") {
            throw new Error(`Stripe refund returned status "${res.status}".`);
          }

          refundRef = res.refundId;
          mock = res.mock;
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Stripe cashback refund failed.";
        await db
          .update(commitmentCashbackEvents)
          .set({
            status: "failed",
            metaJson: {
              ...prevMeta,
              payoutMethod: "stripe_refund",
              failureReason: reason.slice(0, 240),
              failedAt: new Date().toISOString(),
            },
          })
          .where(
            and(
              eq(commitmentCashbackEvents.id, eventId),
              eq(commitmentCashbackEvents.status, "pending")
            )
          );
        return jsonError(
          "PAYOUT_FAILED",
          502,
          "Failed to issue cashback refund to original payment method."
        );
      }
    } else if (payoutMethod === "mock_refund") {
      if (cfg.isProduction && cfg.appMode === "hosted") {
        await db
          .update(commitmentCashbackEvents)
          .set({
            status: "failed",
            metaJson: {
              ...prevMeta,
              payoutMethod: "mock_refund",
              failureReason: "MOCK_REFUND_FORBIDDEN_IN_HOSTED_PROD",
              failedAt: new Date().toISOString(),
            },
          })
          .where(
            and(
              eq(commitmentCashbackEvents.id, eventId),
              eq(commitmentCashbackEvents.status, "pending")
            )
          );
        return jsonError(
          "PAYOUT_FAILED",
          500,
          "Mock cashback refunds are forbidden in hosted production."
        );
      }
      refundRef = `mock_cb_${externalRef.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48)}`;
      mock = true;
    } else {
      // Live Paddle or expired Stripe PI refund window requires manual SEPA / MoR credit note disbursement.
      const manualRef =
        typeof prevMeta.refundRef === "string" && prevMeta.refundRef.length > 0
          ? prevMeta.refundRef
          : `manual_credit:${externalRef}`;

      return NextResponse.json(
        {
          ok: true,
          status: "pending",
          payoutMethod: "manual_sepa_mor_credit_note",
          commitmentPassId: pass.id,
          eventId,
          externalRef,
          refundRef: manualRef,
          amountCents,
          manualActionRequired: true,
        },
        { status: 202 }
      );
    }

    // Phase 3: Short CAS transaction to commit settled payout and pass balance atomically.
    const settledAt = new Date();
    const committed = await db.transaction(async (tx) => {
      const [settledEvent] = await tx
        .update(commitmentCashbackEvents)
        .set({
          status: "settled",
          metaJson: {
            ...prevMeta,
            payoutMethod,
            refundRef,
            mock,
            settledAt: settledAt.toISOString(),
          },
        })
        .where(
          and(
            eq(commitmentCashbackEvents.id, eventId),
            eq(commitmentCashbackEvents.status, "pending")
          )
        )
        .returning({ id: commitmentCashbackEvents.id });

      if (!settledEvent) {
        const [currentPass] = await tx
          .select()
          .from(commitmentPasses)
          .where(eq(commitmentPasses.id, pass.id))
          .limit(1);
        return { alreadyCommitted: true as const, updatedPass: currentPass };
      }

      const [updatedPass] = await tx
        .update(commitmentPasses)
        .set({
          refundedCashbackCents: sql`${commitmentPasses.refundedCashbackCents} + ${amountCents}`,
          status: sql`CASE WHEN ${commitmentPasses.blocksEvaluated} >= ${commitmentPasses.blocksTotal} AND ${commitmentPasses.refundedCashbackCents} + ${amountCents} >= ${commitmentPasses.earnedCashbackCents} AND ${commitmentPasses.status} <> 'cancelled' THEN 'settled' ELSE ${commitmentPasses.status} END`,
          updatedAt: settledAt,
        })
        .where(
          and(
            eq(commitmentPasses.id, pass.id),
            sql`${commitmentPasses.refundedCashbackCents} + ${amountCents} <= ${commitmentPasses.earnedCashbackCents}`
          )
        )
        .returning();

      if (!updatedPass) {
        throw new Error(`Cashback payout ${eventId} exceeds earned cashback balance.`);
      }

      return { alreadyCommitted: false as const, updatedPass };
    });

    return NextResponse.json({
      ok: true,
      status: "settled",
      alreadyCommitted: committed.alreadyCommitted,
      payoutMethod,
      mock,
      commitmentPassId: pass.id,
      eventId,
      externalRef,
      refundRef,
      amountCents,
      passStatus: committed.updatedPass?.status ?? pass.status,
      earnedCashbackCents:
        committed.updatedPass?.earnedCashbackCents ?? pass.earnedCashbackCents,
      refundedCashbackCents:
        committed.updatedPass?.refundedCashbackCents ?? pass.refundedCashbackCents,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
