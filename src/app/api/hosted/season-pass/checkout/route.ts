import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { invoices, orderConfirmations, users } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getConfig, isHostedMode } from "@/lib/config";
import { sendSeasonPassConfirmationEmail } from "@/lib/email";
import {
  computeTrueMorAmounts,
  createSeasonPassCheckout,
  getSeasonPassGrossPriceCents,
} from "@/lib/payments/mor";
import { isApprovedPaidCtaLabel } from "@/lib/presets";
import { recordReferralCommissionForInvoice } from "@/lib/referrals";
import {
  getRequestMeta,
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  parseJsonBody,
} from "@/app/api/_lib/http";

const checkoutSchema = z.object({
  tier: z.enum(["solo", "group"]),
  ctaLabel: z.string().trim().min(1, "Payment button label (§ 312j BGB) is required.").max(200),
  withdrawalConsentChecked: z.literal(true, {
    errorMap: () => ({
      message: "Explicit § 356 Abs. 4 BGB withdrawal-loss consent is required.",
    }),
  }),
});

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError(
        "SELF_HOSTED_MODE",
        403,
        "Season Pass checkout is only available in hosted mode."
      );
    }

    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const body = await parseJsonBody(request, checkoutSchema);
    if (!body.ok) return body.response;

    const { tier, ctaLabel, withdrawalConsentChecked } = body.data;
    if (!isApprovedPaidCtaLabel(ctaLabel)) {
      return jsonError(
        "INVALID_PAID_CTA_LABEL",
        400,
        "Payment CTA label is not in the approved § 312j BGB allowlist."
      );
    }
    const grossAmountCents = getSeasonPassGrossPriceCents(tier);
    const orderType = tier === "group" ? "season_pass_group" : "season_pass_solo";
    const baseUrl = getSafeAppBaseUrl(request);

    // Log § 312j BGB order confirmation & § 356 Abs. 4 withdrawal consent before payment.
    await db.insert(orderConfirmations).values({
      userId: user.id,
      orderType,
      grossPriceCents: grossAmountCents,
      feePct: 0,
      monthlyCapCents: 0,
      currency: "EUR",
      ctaLabel,
      withdrawalConsentChecked,
      ipHash: meta.ipHash,
    });

    const checkout = await createSeasonPassCheckout({
      user,
      tier,
      successUrl: `${baseUrl}/settings?pass=success`,
      cancelUrl: `${baseUrl}/settings?pass=cancelled`,
    });

    // In non-production mock mode, complete checkout immediately and issue durable-medium proof.
    if (checkout.mock && process.env.NODE_ENV !== "production") {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ONE_YEAR_MS);
      const amounts = computeTrueMorAmounts({ grossAmountCents });

      await db.transaction(async (tx) => {
        const [invoice] = await tx
          .insert(invoices)
          .values({
            userId: user.id,
            provider: "mock",
            externalId: checkout.externalId,
            kind: orderType,
            grossAmountCents: amounts.grossAmountCents,
            vatAmountCents: amounts.vatAmountCents,
            morFeeCents: amounts.morFeeCents,
            netAmountCents: amounts.netAmountCents,
            currency: "EUR",
            status: "paid",
            hostedReceiptUrl: `${baseUrl}/settings?mock_receipt=${encodeURIComponent(checkout.externalId)}`,
          })
          .onConflictDoNothing()
          .returning();

        await tx
          .update(users)
          .set({
            seasonPassTier: tier,
            seasonPassExpiresAt: expiresAt,
            seasonPassProvider: "mock",
            seasonPassExternalId: checkout.externalId,
            updatedAt: now,
          })
          .where(eq(users.id, user.id));

        if (invoice) {
          await recordReferralCommissionForInvoice(tx, invoice, user, {
            ipHash: meta.ipHash,
          });
        }
      });

      const cfg = getConfig();
      await sendSeasonPassConfirmationEmail({
        userId: user.id,
        toEmail: user.email,
        locale: user.locale,
        tier,
        grossAmountCents,
        currency: "EUR",
        morProvider: cfg.morProvider,
        expiresAt,
      });

      return NextResponse.json({
        ok: true,
        mockCompleted: true,
        provider: checkout.provider,
        externalId: checkout.externalId,
        checkoutUrl: checkout.checkoutUrl,
        expiresAt: expiresAt.toISOString(),
      });
    }

    return NextResponse.json({
      ok: true,
      mockCompleted: false,
      provider: checkout.provider,
      externalId: checkout.externalId,
      checkoutUrl: checkout.checkoutUrl,
      grossAmountCents: checkout.grossAmountCents,
      currency: checkout.currency,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
