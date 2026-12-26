import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoices, users } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { sendSeasonPassConfirmationEmail } from "@/lib/email";
import {
  computeTrueMorAmounts,
  getSeasonPassGrossPriceCents,
  verifyPaddleSignature,
} from "@/lib/payments/mor";
import {
  clawbackReferralCommissionForInvoice,
  recordReferralCommissionForInvoice,
} from "@/lib/referrals";
import { handleRouteError, jsonError } from "@/app/api/_lib/http";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function parseMinorUnits(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Math.max(0, Number.parseInt(value.trim(), 10));
  }
  return null;
}

interface PaddleWebhookPayload {
  event_type?: string;
  data?: {
    id?: string;
    transaction_id?: string;
    action?: string;
    currency_code?: string;
    items?: Array<{
      price?: {
        id?: string;
      };
      price_id?: string;
      quantity?: number;
    }>;
    custom_data?: {
      lockdinUserId?: string;
      tier?: string;
    };
    details?: {
      totals?: {
        total?: string | number;
        subtotal?: string | number;
        tax?: string | number;
        fee?: string | number;
      };
    };
    receipt_url?: string;
    checkout?: {
      url?: string;
    };
  };
}

/**
 * Paddle Billing (MoR) webhook handler ([K-08], [H-05]):
 * - Verifies ±5 min replay window + constant-time HMAC signature over raw body.
 * - `transaction.completed`: extracts true subtotal/tax/fee, inserts idempotent invoice with
 *   MoR `hostedReceiptUrl`, activates Season Pass, records 50% net referral commission.
 * - `adjustment.created` / `transaction.refunded`: marks invoice refunded/disputed and claws back
 *   even `"payable"` referral commissions.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody = await request.text();
    const sigHeader = request.headers.get("paddle-signature");
    const secret = getConfig().paddle.webhookSecret ?? "";

    if (!verifyPaddleSignature(rawBody, sigHeader, secret)) {
      return jsonError("INVALID_SIGNATURE", 401, "Invalid or expired Paddle webhook signature.");
    }

    let payload: PaddleWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as PaddleWebhookPayload;
    } catch {
      return jsonError("INVALID_JSON", 400, "Invalid JSON payload.");
    }

    const eventType = payload.event_type ?? "";
    const data = payload.data ?? {};
    const now = new Date();

    if (eventType === "transaction.completed") {
      const externalId = data.id?.trim();
      const userId = data.custom_data?.lockdinUserId?.trim();

      if (!externalId || !userId) {
        return NextResponse.json({ ok: true, ignored: true });
      }

      const totals = data.details?.totals;
      const grossAmountCents = parseMinorUnits(totals?.total) ?? 0;
      if (grossAmountCents <= 0) {
        return jsonError("INVALID_AMOUNT", 400, "Transaction gross amount must be positive.");
      }

      const currency = (data.currency_code ?? "").trim().toUpperCase();
      if (currency !== "EUR") {
        return jsonError("INVALID_CURRENCY", 400, "Season Pass transactions must be in EUR.");
      }

      const cfg = getConfig();
      const soloPriceId = cfg.paddle.soloPriceId;
      const groupPriceId = cfg.paddle.groupPriceId;
      const rawCustomTier = data.custom_data?.tier?.trim();
      let tier: "solo" | "group" = rawCustomTier === "group" ? "group" : "solo";

      // CRITICAL [RT-M12]: When live Paddle price IDs are configured, derive tier from matched line item.
      if (soloPriceId || groupPriceId) {
        const items = Array.isArray(data.items) ? data.items : [];
        const matched: Array<{ tier: "solo" | "group"; quantity: number | null }> = [];
        for (const item of items) {
          const priceId = item?.price?.id?.trim() || item?.price_id?.trim() || "";
          const quantity =
            typeof item?.quantity === "number" && Number.isFinite(item.quantity)
              ? item.quantity
              : null;
          if (soloPriceId && priceId === soloPriceId) {
            matched.push({ tier: "solo", quantity });
          } else if (groupPriceId && priceId === groupPriceId) {
            matched.push({ tier: "group", quantity });
          }
        }

        if (items.length !== 1 || matched.length !== 1 || matched[0].quantity !== 1) {
          return jsonError(
            "TIER_PRICE_MISMATCH",
            400,
            "Transaction items must contain exactly one matching Season Pass price with quantity 1."
          );
        }

        const matchedTier = matched[0].tier;
        if (rawCustomTier && rawCustomTier !== matchedTier) {
          return jsonError(
            "TIER_PRICE_MISMATCH",
            400,
            "Transaction tier metadata does not match the purchased Paddle price ID."
          );
        }
        tier = matchedTier;
      }

      const minExpectedGrossCents = getSeasonPassGrossPriceCents(tier);
      if (grossAmountCents < minExpectedGrossCents) {
        return jsonError(
          "UNDERPAID_TRANSACTION",
          400,
          `Transaction gross amount (${grossAmountCents}) is below the required price (${minExpectedGrossCents}) for the ${tier} Season Pass.`
        );
      }

      const amounts = computeTrueMorAmounts({
        grossAmountCents,
        subtotalCents: parseMinorUnits(totals?.subtotal),
        vatAmountCents: parseMinorUnits(totals?.tax),
        morFeeCents: parseMinorUnits(totals?.fee),
      });

      const kind = tier === "group" ? "season_pass_group" : "season_pass_solo";
      let hostedReceiptUrl: string | null = null;
      if (typeof data.receipt_url === "string" && data.receipt_url.trim().startsWith("https://")) {
        try {
          const parsedUrl = new URL(data.receipt_url.trim());
          if (parsedUrl.protocol === "https:") {
            hostedReceiptUrl = parsedUrl.toString();
          }
        } catch {
          hostedReceiptUrl = null;
        }
      }
      const expiresAt = new Date(now.getTime() + ONE_YEAR_MS);

      const fulfilled = await db.transaction(async (tx) => {
        const userRows = await tx
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (userRows.length === 0 || userRows[0].deletedAt) return null;
        const user = userRows[0];

        const inserted = await tx
          .insert(invoices)
          .values({
            userId: user.id,
            provider: "paddle",
            externalId,
            kind,
            grossAmountCents: amounts.grossAmountCents,
            vatAmountCents: amounts.vatAmountCents,
            morFeeCents: amounts.morFeeCents,
            netAmountCents: amounts.netAmountCents,
            currency,
            status: "paid",
            hostedReceiptUrl,
          })
          .onConflictDoNothing()
          .returning();

        if (inserted.length === 0) {
          return null; // Idempotent replay protection via UNIQUE(provider, external_id).
        }
        const invoice = inserted[0];

        await tx
          .update(users)
          .set({
            seasonPassTier: tier,
            seasonPassExpiresAt: expiresAt,
            seasonPassProvider: "paddle",
            seasonPassExternalId: externalId,
            updatedAt: now,
          })
          .where(eq(users.id, user.id));

        await recordReferralCommissionForInvoice(tx, invoice, user);

        return { user, invoice };
      });

      if (fulfilled) {
        await sendSeasonPassConfirmationEmail({
          userId: fulfilled.user.id,
          toEmail: fulfilled.user.email,
          locale: fulfilled.user.locale,
          tier,
          grossAmountCents: fulfilled.invoice.grossAmountCents,
          currency: fulfilled.invoice.currency,
          morProvider: "paddle",
          expiresAt,
          hostedReceiptUrl,
        });
      }

      return NextResponse.json({ ok: true });
    }

    if (eventType === "adjustment.created" || eventType === "transaction.refunded") {
      const action = data.action?.toLowerCase();
      // Ignore chargeback_warning; only process confirmed refund / chargeback / credit adjustments ([RT-M10]).
      if (
        eventType === "adjustment.created" &&
        (!action || !["refund", "chargeback", "credit"].includes(action))
      ) {
        return NextResponse.json({ ok: true, ignored: true });
      }

      const txId = (data.transaction_id ?? data.id)?.trim();
      if (!txId) {
        return NextResponse.json({ ok: true, ignored: true });
      }

      const nextStatus = action === "chargeback" ? "disputed" : "refunded";

      await db.transaction(async (tx) => {
        const matched = await tx
          .select({
            id: invoices.id,
            provider: invoices.provider,
            kind: invoices.kind,
            externalId: invoices.externalId,
          })
          .from(invoices)
          .where(and(eq(invoices.provider, "paddle"), eq(invoices.externalId, txId)));

        for (const inv of matched) {
          await tx
            .update(invoices)
            .set({ status: nextStatus })
            .where(eq(invoices.id, inv.id));

          // Revoke Season Pass when its MoR invoice is refunded/charged back ([RT-H03]).
          if (
            (inv.kind === "season_pass_solo" || inv.kind === "season_pass_group") &&
            inv.provider !== "stripe_lim_fee"
          ) {
            await tx
              .update(users)
              .set({
                seasonPassTier: "none",
                seasonPassExpiresAt: null,
                seasonPassExternalId: null,
                seasonPassProvider: null,
                updatedAt: now,
              })
              .where(
                and(
                  eq(users.seasonPassExternalId, inv.externalId),
                  eq(users.seasonPassProvider, inv.provider)
                )
              );
          }

          // CRITICAL [K-08]: Claws back even already-"payable" commissions.
          await clawbackReferralCommissionForInvoice(tx, inv.id, now);
        }
      });

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true, ignored: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
