import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  activityEvents,
  invoices,
  ledgerEntries,
  pactMembers,
  pacts,
  type LedgerMetadata,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isHostedMode, isLimP2pEnabled } from "@/lib/config";
import { chargeOffSessionPaymentIntent } from "@/lib/payments/stripe";
import { handleRouteError, jsonError, parseJsonBody } from "@/app/api/_lib/http";

const retryPaymentSchema = z.object({
  ledgerEntryId: z.string().uuid(),
});

const RETRY_LEASE_MS = 2 * 60 * 1000;

type RetryMeta = LedgerMetadata & {
  retrying?: boolean;
  retryAttempt?: number;
};

/**
 * Retries a failed monthly LIM charge while within its grace period ([H-07], [RT-H02]).
 * Two-phase outbox:
 * 1. Short `FOR UPDATE` tx validates `grace_period` & deadline and marks `metaJson.retrying = true`.
 * 2. Executes `chargeOffSessionPaymentIntent` strictly OUTSIDE DB transaction.
 * 3. Short tx settles charge + fee invoice + restores member `"active"` (or clears `retrying`).
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError("SELF_HOSTED_MODE", 403, "LIM billing is only available in hosted mode.");
    }
    if (!isLimP2pEnabled()) {
      return jsonError(
        "LIM_DISABLED",
        403,
        "Locked-In Mode (LIM) is disabled pending BaFin/ZAG clearance."
      );
    }

    const user = await requireSessionUser();
    const body = await parseJsonBody(request, retryPaymentSchema);
    if (!body.ok) return body.response;

    if (!user.stripeCustomerId || !user.stripeDefaultPaymentMethodId) {
      return jsonError(
        "MISSING_PAYMENT_METHOD",
        400,
        "Add a valid payment card before retrying payment."
      );
    }

    const now = new Date();

    // Phase 1: Lock and claim retry lease in a short DB transaction.
    const claim = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.id, body.data.ledgerEntryId))
        .for("update")
        .limit(1);

      if (rows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Ledger entry not found." };
      }
      const entry = rows[0];

      if (entry.userId !== user.id) {
        return { error: "FORBIDDEN" as const, status: 403, message: "Not your ledger entry." };
      }

      if (entry.type !== "lim_monthly_charge" || entry.status !== "grace_period") {
        return {
          error: "INVALID_ENTRY_STATUS" as const,
          status: 409,
          message: "Only grace_period monthly LIM charges can be retried.",
        };
      }

      if (!entry.graceDeadlineAt || entry.graceDeadlineAt.getTime() <= now.getTime()) {
        return {
          error: "GRACE_PERIOD_EXPIRED" as const,
          status: 409,
          message: "The grace period for this charge has expired.",
        };
      }

      const currentMeta = (entry.metaJson ?? {}) as RetryMeta;
      if (
        currentMeta.retrying === true &&
        now.getTime() - entry.updatedAt.getTime() < RETRY_LEASE_MS
      ) {
        return {
          error: "RETRY_IN_PROGRESS" as const,
          status: 409,
          message: "A payment retry is already in progress for this charge.",
        };
      }

      const prevAttempt =
        typeof currentMeta.retryAttempt === "number" &&
        Number.isFinite(currentMeta.retryAttempt) &&
        currentMeta.retryAttempt >= 0
          ? Math.trunc(currentMeta.retryAttempt)
          : 0;
      const isStaleLeaseTakeover = currentMeta.retrying === true && prevAttempt > 0;
      const retryAttempt = isStaleLeaseTakeover ? prevAttempt : prevAttempt + 1;
      const retryMeta: RetryMeta = { ...currentMeta, retrying: true, retryAttempt };

      await tx
        .update(ledgerEntries)
        .set({
          metaJson: retryMeta as LedgerMetadata,
          updatedAt: now,
        })
        .where(eq(ledgerEntries.id, entry.id));

      return { ok: true as const, entry, retryAttempt, retryMeta };
    });

    if ("error" in claim && claim.error) {
      return jsonError(claim.error, claim.status, claim.message);
    }

    const entry = claim.entry;
    const idempotencyKey = `lim_retry_${entry.id}_a${claim.retryAttempt}`;

    // Phase 2: Execute external Stripe charge strictly OUTSIDE any DB transaction.
    let chargeResult: Awaited<ReturnType<typeof chargeOffSessionPaymentIntent>>;
    try {
      chargeResult = await chargeOffSessionPaymentIntent({
        customerId: user.stripeCustomerId as string,
        paymentMethodId: user.stripeDefaultPaymentMethodId as string,
        amountCents: entry.amountCents,
        currency: entry.currency,
        idempotencyKey,
        description: `LOCKDIN LIM Grace Retry (${entry.billingMonth ?? ""})`,
        metadata: {
          pactId: entry.pactId,
          userId: user.id,
          ledgerEntryId: entry.id,
          retryAttempt: String(claim.retryAttempt),
        },
      });
    } catch (err) {
      await db
        .update(ledgerEntries)
        .set({
          metaJson: { ...claim.retryMeta, retrying: false } as LedgerMetadata,
          updatedAt: new Date(),
        })
        .where(and(eq(ledgerEntries.id, entry.id), eq(ledgerEntries.status, "grace_period")))
        .catch(() => {});
      throw err;
    }

    const finishedAt = new Date();

    if (!chargeResult.ok) {
      await db.transaction(async (tx) => {
        const [latest] = await tx
          .select({ status: ledgerEntries.status, metaJson: ledgerEntries.metaJson })
          .from(ledgerEntries)
          .where(eq(ledgerEntries.id, entry.id))
          .for("update")
          .limit(1);

        if (latest?.status === "grace_period") {
          await tx
            .update(ledgerEntries)
            .set({
              metaJson: {
                ...((latest.metaJson ?? {}) as RetryMeta),
                retrying: false,
                failureCode: chargeResult.failureCode,
              } as LedgerMetadata,
              updatedAt: finishedAt,
            })
            .where(eq(ledgerEntries.id, entry.id));
        }
      });

      return jsonError(
        "PAYMENT_FAILED",
        402,
        chargeResult.failureMessage || "Card payment failed.",
        { failureCode: chargeResult.failureCode }
      );
    }

    // Phase 3: Settle charge, insert platform fee invoice, and restore active membership.
    const finalStatus = await db.transaction(async (tx) => {
      const [latest] = await tx
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.id, entry.id))
        .for("update")
        .limit(1);

      if (!latest) {
        return "settled" as const;
      }
      if (latest.status !== "grace_period" && latest.status !== "defaulted") {
        // NEVER overwrite concurrent "disputed" / "refunded" / already-"settled" states ([RT-H02]).
        return latest.status;
      }

      const settledRows = await tx
        .update(ledgerEntries)
        .set({
          status: "settled",
          stripePaymentIntentId: chargeResult.paymentIntentId,
          metaJson: {
            ...((latest.metaJson ?? {}) as RetryMeta),
            retrying: false,
            retryAttempt: claim.retryAttempt,
            mockPayment: chargeResult.mock,
          } as LedgerMetadata,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(ledgerEntries.id, entry.id),
            inArray(ledgerEntries.status, ["grace_period", "defaulted"])
          )
        )
        .returning({ id: ledgerEntries.id });

      if (settledRows.length === 0) {
        return latest.status;
      }

      const underlyingIds = latest.metaJson?.underlyingEntryIds ?? [];
      if (underlyingIds.length > 0) {
        await tx
          .update(ledgerEntries)
          .set({ status: "settled", updatedAt: finishedAt })
          .where(
            and(
              inArray(ledgerEntries.id, underlyingIds),
              inArray(ledgerEntries.status, ["pending", "grace_period", "defaulted"])
            )
          );
      }

      if (latest.feeAmountCents > 0) {
        await tx
          .insert(ledgerEntries)
          .values({
            pactId: latest.pactId,
            userId: user.id,
            type: "platform_fee",
            amountCents: latest.feeAmountCents,
            principalAmountCents: 0,
            feeAmountCents: latest.feeAmountCents,
            currency: latest.currency,
            status: "settled",
            billingMonth: latest.billingMonth,
            stripePaymentIntentId: chargeResult.paymentIntentId,
            externalRef: `platform_fee:${latest.id}`,
            metaJson: { mockPayment: chargeResult.mock },
          })
          .onConflictDoNothing();

        const vatCents =
          latest.feeAmountCents - Math.round((latest.feeAmountCents * 100) / 119);
        await tx
          .insert(invoices)
          .values({
            userId: user.id,
            provider: "stripe_lim_fee",
            externalId: `lim_fee_${latest.id}`,
            kind: "lim_service_fee",
            grossAmountCents: latest.feeAmountCents,
            vatAmountCents: Math.max(0, vatCents),
            morFeeCents: 0,
            netAmountCents: Math.max(0, latest.feeAmountCents - vatCents),
            currency: latest.currency,
            status: "paid",
          })
          .onConflictDoNothing();
      }

      const [pactRow] = await tx
        .select({ status: pacts.status })
        .from(pacts)
        .where(eq(pacts.id, latest.pactId))
        .limit(1);

      if (pactRow?.status === "active") {
        await tx
          .update(pactMembers)
          .set({ status: "active" })
          .where(
            and(
              eq(pactMembers.pactId, latest.pactId),
              eq(pactMembers.userId, user.id),
              eq(pactMembers.status, "defaulted")
            )
          );
      }

      await tx.insert(activityEvents).values({
        pactId: latest.pactId,
        userId: user.id,
        eventType: "lim_retry_settled",
        payloadJson: {
          amountCents: latest.amountCents,
          currency: latest.currency,
          status: "settled",
        },
      });

      return "settled" as const;
    });

    return NextResponse.json({
      ok: true,
      paymentIntentId: chargeResult.paymentIntentId,
      status: finalStatus,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
