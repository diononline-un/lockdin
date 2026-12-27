import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { escrowWebhookEvents, ledgerEntries, users } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { sha256Hex } from "@/lib/crypto";
import { computeAdditiveEscrowClawback } from "@/lib/engine/lim-billing";
import { getEscrowAdapter } from "@/lib/payments/escrow";
import { handleRouteError, jsonError } from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const MAX_WEBHOOK_BODY_BYTES = 256_000;

interface GenericEscrowWebhookPayload {
  EventType?: string;
  eventType?: string;
  event_type?: string;
  type?: string;
  ResourceId?: string | number;
  resourceId?: string | number;
  resource_id?: string | number;
  EventId?: string | number;
  eventId?: string | number;
  event_id?: string | number;
  id?: string | number;
  Date?: string | number;
  date?: string | number;
  data?: {
    id?: string | number;
    object?: {
      id?: string | number;
    };
  };
}

function asTrimmedString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/**
 * Regulated EU Escrow webhook handler:
 * - Enforces 256,000-byte raw body limit (413) prior to HMAC verification (MITTEL-07).
 * - Cleanly rejects mock escrow in production with 403 (MITTEL-01).
 * - Verifies constant-time provider signature over raw request body (401 INVALID_SIGNATURE).
 * - Deduplicates via UNIQUE(provider, external_event_id) in `escrow_webhook_events`.
 * - Resolves authoritative provider event state and maintains K-01 realized-pot integrity (HOCH-04).
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const parsedLength = Number(contentLengthHeader);
      if (Number.isFinite(parsedLength) && parsedLength > MAX_WEBHOOK_BODY_BYTES) {
        return jsonError(
          "PAYLOAD_TOO_LARGE",
          413,
          "Escrow webhook payload exceeds maximum allowed size (256 KB)."
        );
      }
    }

    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
      return jsonError(
        "PAYLOAD_TOO_LARGE",
        413,
        "Escrow webhook payload exceeds maximum allowed size (256 KB)."
      );
    }

    const cfg = getConfig();
    if (cfg.isProduction && cfg.escrowProvider === "mock") {
      return jsonError(
        "ESCROW_MOCK_DISABLED_IN_PROD",
        403,
        "Mock escrow provider is disabled in production."
      );
    }

    const adapter = getEscrowAdapter();

    const sig = adapter.verifyWebhookSignature(rawBody, request.headers);
    if (!sig.valid) {
      return jsonError(
        "INVALID_SIGNATURE",
        401,
        sig.reason ?? "Invalid escrow webhook signature."
      );
    }

    let payload: GenericEscrowWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as GenericEscrowWebhookPayload;
    } catch {
      return jsonError("INVALID_JSON", 400, "Invalid JSON payload.");
    }

    const eventType = asTrimmedString(
      payload.EventType ?? payload.eventType ?? payload.event_type ?? payload.type
    ).toUpperCase();
    if (!eventType) {
      return jsonError("VALIDATION_ERROR", 400, "Missing escrow webhook event type.");
    }

    const resourceId = asTrimmedString(
      payload.ResourceId ??
        payload.resourceId ??
        payload.resource_id ??
        payload.data?.id ??
        payload.data?.object?.id
    );

    const explicitEventId = asTrimmedString(
      payload.EventId ?? payload.eventId ?? payload.event_id ?? payload.id
    );
    const eventTimestamp = asTrimmedString(payload.Date ?? payload.date);
    const externalEventId =
      explicitEventId ||
      (resourceId && eventTimestamp
        ? `${eventType}:${resourceId}:${eventTimestamp}`
        : `${eventType}:${resourceId || "none"}:${sha256Hex(rawBody).slice(0, 24)}`);

    const now = new Date();

    const insertedEvents = await db
      .insert(escrowWebhookEvents)
      .values({
        provider: adapter.provider,
        externalEventId,
        eventType,
      })
      .onConflictDoNothing({
        target: [escrowWebhookEvents.provider, escrowWebhookEvents.externalEventId],
      })
      .returning({ id: escrowWebhookEvents.id });

    if (insertedEvents.length === 0) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    const insertedEventId = insertedEvents[0].id;

    try {
      const needsResolution =
        Boolean(resourceId) &&
        (eventType === "KYC_SUCCEEDED" ||
          eventType === "KYC_REGULAR" ||
          eventType === "KYC_FAILED" ||
          eventType === "KYC_REFUSED" ||
          eventType === "PAYIN_REFUND_SUCCEEDED" ||
          eventType === "DISPUTE_CREATED");
      const resolved = needsResolution
        ? await adapter.resolveWebhookEvent({ eventType, resourceId })
        : {};

      await db.transaction(async (tx) => {
        switch (eventType) {
          case "KYC_SUCCEEDED":
          case "KYC_REGULAR": {
            const targetEscrowUserId = resolved.escrowUserId ?? resourceId;
            if (targetEscrowUserId) {
              await tx
                .update(users)
                .set({
                  escrowKycLevel: resolved.kycLevel ?? "regular",
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(users.escrowProvider, adapter.provider),
                    eq(users.escrowUserId, targetEscrowUserId)
                  )
                );
            }
            break;
          }
          case "KYC_FAILED":
          case "KYC_REFUSED": {
            const targetEscrowUserId = resolved.escrowUserId ?? resourceId;
            if (targetEscrowUserId) {
              await tx
                .update(users)
                .set({
                  escrowKycLevel: resolved.kycLevel ?? "none",
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(users.escrowProvider, adapter.provider),
                    eq(users.escrowUserId, targetEscrowUserId)
                  )
                );
            }
            break;
          }
          case "PAYIN_NORMAL_SUCCEEDED":
          case "PAYOUT_NORMAL_SUCCEEDED":
          case "TRANSFER_NORMAL_SUCCEEDED": {
            console.info(
              `[LOCKDIN][ESCROW:${adapter.provider}] confirmed event=${eventType} resource=${resourceId || "none"}`
            );
            break;
          }
          case "PAYIN_REFUND_SUCCEEDED":
          case "DISPUTE_CREATED": {
            const isDispute = eventType === "DISPUTE_CREATED";
            const targetPayInId =
              adapter.provider === "mock"
                ? (resolved.payInId ?? resourceId)
                : (resolved.payInId ?? "");
            if (targetPayInId) {
              const limCharges = await tx
                .select()
                .from(ledgerEntries)
                .where(
                  and(
                    eq(ledgerEntries.type, "lim_monthly_charge"),
                    eq(ledgerEntries.stripePaymentIntentId, targetPayInId)
                  )
                )
                .for("update");

              for (const charge of limCharges) {
                const existingAdjustments = await tx
                  .select({
                    principalAmountCents: ledgerEntries.principalAmountCents,
                    feeAmountCents: ledgerEntries.feeAmountCents,
                  })
                  .from(ledgerEntries)
                  .where(
                    and(
                      eq(ledgerEntries.pactId, charge.pactId),
                      eq(ledgerEntries.stripePaymentIntentId, targetPayInId),
                      inArray(ledgerEntries.type, ["refund", "dispute_clawback"]),
                      eq(ledgerEntries.status, "settled")
                    )
                  );

                let alreadyAccountedPrincipal = 0;
                let alreadyRefundedFee = 0;
                for (const adj of existingAdjustments) {
                  alreadyAccountedPrincipal += Math.max(
                    0,
                    Math.trunc(adj.principalAmountCents)
                  );
                  alreadyRefundedFee += Math.max(0, Math.trunc(adj.feeAmountCents));
                }

                const rawAmountCents =
                  typeof resolved.amountCents === "number" &&
                  Number.isFinite(resolved.amountCents)
                    ? Math.max(0, Math.trunc(resolved.amountCents))
                    : null;

                // HOCH-04: Mangopay/Lemonway report PER-EVENT refund/dispute amounts (not cumulative).
                const clawback = computeAdditiveEscrowClawback({
                  chargePrincipalCents: charge.principalAmountCents,
                  chargeFeeCents: charge.feeAmountCents,
                  alreadyClawedBackPrincipalCents: alreadyAccountedPrincipal,
                  alreadyRefundedFeeCents: alreadyRefundedFee,
                  eventAmountCents: rawAmountCents,
                  isDispute,
                });

                let recordedPrincipal = clawback.deltaPrincipalCents;
                const recordedFee = clawback.deltaFeeCents;

                if (recordedPrincipal > 0 || recordedFee > 0) {
                  const insertedClawback = await tx
                    .insert(ledgerEntries)
                    .values({
                      pactId: charge.pactId,
                      userId: charge.userId,
                      type: isDispute ? "dispute_clawback" : "refund",
                      amountCents: recordedPrincipal + recordedFee,
                      principalAmountCents: recordedPrincipal,
                      feeAmountCents: recordedFee,
                      currency: charge.currency,
                      status: "settled",
                      stripePaymentIntentId: targetPayInId,
                      externalRef: `escrow_event:${externalEventId}:${charge.id}`,
                      metaJson: isDispute
                        ? { disputeId: resourceId || externalEventId }
                        : { refundId: resourceId || externalEventId },
                    })
                    .onConflictDoNothing()
                    .returning({ id: ledgerEntries.id });

                  if (insertedClawback.length === 0) {
                    recordedPrincipal = 0;
                  }
                }

                if (isDispute) {
                  await tx
                    .update(ledgerEntries)
                    .set({ status: "disputed", updatedAt: now })
                    .where(eq(ledgerEntries.id, charge.id));
                } else if (
                  charge.status !== "disputed" &&
                  alreadyAccountedPrincipal + recordedPrincipal >=
                    Math.max(0, Math.trunc(charge.principalAmountCents))
                ) {
                  await tx
                    .update(ledgerEntries)
                    .set({ status: "refunded", updatedAt: now })
                    .where(eq(ledgerEntries.id, charge.id));
                }
              }
            }
            if (isDispute) {
              console.warn(
                `[LOCKDIN][ESCROW:${adapter.provider}] dispute event=${eventType} resource=${resourceId || "none"} payIn=${targetPayInId || "none"}`
              );
            } else {
              console.info(
                `[LOCKDIN][ESCROW:${adapter.provider}] refund event=${eventType} resource=${resourceId || "none"} payIn=${targetPayInId || "none"}`
              );
            }
            break;
          }
          default: {
            break;
          }
        }
      });
    } catch (processingErr) {
      // Remove the idempotency record on transient resolution/tx failure so the provider can retry.
      await db
        .delete(escrowWebhookEvents)
        .where(eq(escrowWebhookEvents.id, insertedEventId))
        .catch(() => {});
      throw processingErr;
    }

    return NextResponse.json({
      ok: true,
      provider: adapter.provider,
      eventType,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
