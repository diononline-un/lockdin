import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  commitmentPasses,
  invoices,
  orderConfirmations,
  type CommitmentTier,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getConfig, isCommitmentCashbackEnabled, isHostedMode } from "@/lib/config";
import { sendCommitmentPassConfirmationEmail } from "@/lib/email";
import {
  COMMITMENT_PASS_BLOCKS_TOTAL,
  COMMITMENT_PASS_DURATION_WEEKS,
  COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
  computeCommitmentTierPricing,
  getInvoiceKindForCommitmentTier,
} from "@/lib/engine/commitment-pass";
import { computeTrueMorAmounts } from "@/lib/payments/mor";
import { getStripeClient } from "@/lib/payments/stripe";
import { isApprovedPaidCtaLabel } from "@/lib/presets";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordReferralCommissionForInvoice } from "@/lib/referrals";
import {
  COMMITMENT_PASS_TERM_MS,
  buildCommitmentPassContractSpec,
  commitmentPayoutCadenceSchema,
  commitmentTierSchema,
  createSoloCommitmentPactTx,
} from "@/app/api/_lib/commitment-pass";
import {
  getRequestMeta,
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const checkoutSchema = z.object({
  tier: commitmentTierSchema,
  payoutCadence: commitmentPayoutCadenceSchema.optional().default("year_end"),
  ctaLabel: z
    .string()
    .trim()
    .min(1, "Payment button label (§ 312j BGB) is required.")
    .max(200),
  withdrawalConsentChecked: z.boolean(),
});

function getOptionalPaddleCommitmentPriceId(tier: CommitmentTier): string | null {
  const envKey = `PADDLE_COMMITMENT_${tier.toUpperCase()}_PRICE_ID`;
  const raw = process.env[envKey]?.trim();
  return raw && raw.length > 0 ? raw : null;
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`commitment-checkout:${user.id}:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    if (!isHostedMode() || !isCommitmentCashbackEnabled()) {
      return jsonError(
        "COMMITMENT_PASS_DISABLED",
        403,
        "Commitment Cashback Pass checkout is disabled."
      );
    }

    const body = await parseJsonBody(request, checkoutSchema);
    if (!body.ok) return body.response;

    const { tier, payoutCadence, ctaLabel, withdrawalConsentChecked } = body.data;

    if (!isApprovedPaidCtaLabel(ctaLabel)) {
      return jsonError(
        "INVALID_PAID_CTA_LABEL",
        400,
        "Payment CTA label is not in the approved § 312j BGB allowlist."
      );
    }

    if (withdrawalConsentChecked !== true) {
      return jsonError(
        "WITHDRAWAL_CONSENT_REQUIRED",
        400,
        "Explicit § 356 Abs. 4 BGB withdrawal-loss consent is required."
      );
    }

    const cfg = getConfig();
    // Always compute pricing strictly server-side; client price/fee fields are ignored.
    const pricing = computeCommitmentTierPricing(tier);
    const orderType = getInvoiceKindForCommitmentTier(tier);
    const now = new Date();
    const endsAt = new Date(now.getTime() + COMMITMENT_PASS_TERM_MS);
    const contractSpec = buildCommitmentPassContractSpec(tier, now);
    const baseUrl = getSafeAppBaseUrl(request);

    // Non-production mock MoR mode: activate pass, solo 52w pact, invoice, referral cap, and durable-medium email atomically.
    if (cfg.morProvider === "mock") {
      if (cfg.isProduction) {
        return jsonError(
          "MOCK_MOR_FORBIDDEN_IN_PROD",
          500,
          "MOR_PROVIDER=mock is strictly forbidden in production."
        );
      }

      const mockExternalId = `mock_cp_${tier}_${now.getTime()}`;
      const amounts = computeTrueMorAmounts({ grossAmountCents: pricing.grossAmountCents });
      const receiptUrl = `${baseUrl}/settings?mock_receipt=${encodeURIComponent(mockExternalId)}`;

      const created = await db.transaction(async (tx) => {
        const { pact } = await createSoloCommitmentPactTx(tx, {
          user,
          tier,
          startsAt: now,
          now,
        });

        const [pass] = await tx
          .insert(commitmentPasses)
          .values({
            userId: user.id,
            pactId: pact.id,
            tier,
            grossAmountCents: pricing.grossAmountCents,
            serviceFeeCents: pricing.serviceFeeCents,
            maxCashbackCents: pricing.maxCashbackCents,
            earnedCashbackCents: 0,
            forfeitedCents: 0,
            refundedCashbackCents: 0,
            payoutCadence,
            minWorkoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
            durationWeeks: COMMITMENT_PASS_DURATION_WEEKS,
            blocksTotal: COMMITMENT_PASS_BLOCKS_TOTAL,
            blocksPassed: 0,
            blocksEvaluated: 0,
            status: "active",
            provider: "mock",
            externalPaymentId: mockExternalId,
            currency: "EUR",
            rulesHash: contractSpec.rulesHash,
            startsAt: now,
            endsAt,
          })
          .returning();

        await tx.insert(orderConfirmations).values({
          userId: user.id,
          orderType,
          pactId: pact.id,
          grossPriceCents: pricing.grossAmountCents,
          feePct: 0,
          monthlyCapCents: 0,
          currency: "EUR",
          ctaLabel,
          withdrawalConsentChecked: true,
          rulesHash: contractSpec.rulesHash,
          ipHash: meta.ipHash,
        });

        const [invoice] = await tx
          .insert(invoices)
          .values({
            userId: user.id,
            provider: "mock",
            externalId: mockExternalId,
            kind: orderType,
            grossAmountCents: amounts.grossAmountCents,
            vatAmountCents: amounts.vatAmountCents,
            morFeeCents: amounts.morFeeCents,
            netAmountCents: amounts.netAmountCents,
            currency: "EUR",
            status: "paid",
            hostedReceiptUrl: receiptUrl,
          })
          .onConflictDoNothing()
          .returning();

        if (invoice) {
          await recordReferralCommissionForInvoice(tx, invoice, user, {
            ipHash: meta.ipHash,
            serviceFeeCents: pricing.serviceFeeCents,
          });
        }

        return { pass, pact };
      });

      // § 312f Abs. 2 BGB durable-medium contract confirmation email.
      await sendCommitmentPassConfirmationEmail({
        userId: user.id,
        toEmail: user.email,
        locale: user.locale,
        tier,
        grossAmountCents: pricing.grossAmountCents,
        serviceFeeCents: pricing.serviceFeeCents,
        maxCashbackCents: pricing.maxCashbackCents,
        currency: "EUR",
        rulesHash: contractSpec.rulesHash,
        startsAt: now,
        endsAt,
        minWorkoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
        blocksTotal: COMMITMENT_PASS_BLOCKS_TOTAL,
        payoutCadence,
        morProvider: cfg.morProvider,
        hostedReceiptUrl: receiptUrl,
      });

      return NextResponse.json({
        ok: true,
        mockCompleted: true,
        provider: "mock",
        commitmentPassId: created.pass.id,
        pactId: created.pact.id,
        externalId: mockExternalId,
        checkoutUrl: `${baseUrl}/settings?commitment=success&pass=${encodeURIComponent(created.pass.id)}`,
        pricing,
        rulesHash: contractSpec.rulesHash,
        startsAt: now.toISOString(),
        endsAt: endsAt.toISOString(),
      });
    }

    // Live MoR mode (`paddle` | `stripe_managed`): insert pending pass & § 312j log before external HTTP call.
    const pendingPass = await db.transaction(async (tx) => {
      const [pass] = await tx
        .insert(commitmentPasses)
        .values({
          userId: user.id,
          pactId: null,
          tier,
          grossAmountCents: pricing.grossAmountCents,
          serviceFeeCents: pricing.serviceFeeCents,
          maxCashbackCents: pricing.maxCashbackCents,
          earnedCashbackCents: 0,
          forfeitedCents: 0,
          refundedCashbackCents: 0,
          payoutCadence,
          minWorkoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
          durationWeeks: COMMITMENT_PASS_DURATION_WEEKS,
          blocksTotal: COMMITMENT_PASS_BLOCKS_TOTAL,
          blocksPassed: 0,
          blocksEvaluated: 0,
          status: "pending_payment",
          provider: cfg.morProvider,
          externalPaymentId: null,
          currency: "EUR",
          rulesHash: contractSpec.rulesHash,
          startsAt: now,
          endsAt,
        })
        .returning();

      await tx.insert(orderConfirmations).values({
        userId: user.id,
        orderType,
        pactId: null,
        grossPriceCents: pricing.grossAmountCents,
        feePct: 0,
        monthlyCapCents: 0,
        currency: "EUR",
        ctaLabel,
        withdrawalConsentChecked: true,
        rulesHash: contractSpec.rulesHash,
        ipHash: meta.ipHash,
      });

      return pass;
    });

    const successUrl = `${baseUrl}/settings?commitment=success&pass=${encodeURIComponent(pendingPass.id)}`;
    const cancelUrl = `${baseUrl}/settings?commitment=cancelled&pass=${encodeURIComponent(pendingPass.id)}`;

    try {
      let checkoutUrl: string;
      let externalPaymentId: string;

      if (cfg.morProvider === "paddle") {
        if (!cfg.paddle.apiKey) {
          throw new Error("Paddle MoR configuration is incomplete.");
        }
        const configuredPriceId = getOptionalPaddleCommitmentPriceId(tier);
        const item = configuredPriceId
          ? { price_id: configuredPriceId, quantity: 1 }
          : {
              quantity: 1,
              price: {
                description: `LOCKDIN Commitment Cashback Pass — ${tier.toUpperCase()} (52 Weeks)`,
                name: `LOCKDIN Commitment Pass ${tier.toUpperCase()}`,
                unit_price: {
                  amount: String(pricing.grossAmountCents),
                  currency_code: "EUR",
                },
                tax_mode: "internal",
                product: {
                  name: `LOCKDIN Commitment Cashback Pass ${tier.toUpperCase()}`,
                  tax_category: "standard",
                },
              },
            };

        const res = await fetch("https://api.paddle.com/transactions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.paddle.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: [item],
            custom_data: {
              lockdinUserId: user.id,
              commitmentPassId: pendingPass.id,
              commitmentTier: tier,
            },
            checkout: {
              url: successUrl,
            },
          }),
        });

        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          throw new Error(`Paddle transaction error ${res.status}: ${detail.slice(0, 200)}`);
        }

        const json = (await res.json()) as {
          data?: { id?: string; checkout?: { url?: string } };
        };
        const txId = json.data?.id;
        const url = json.data?.checkout?.url;
        if (!txId || !url) {
          throw new Error("Paddle API response did not include transaction id or checkout URL.");
        }
        externalPaymentId = txId;
        checkoutUrl = url;
      } else {
        const stripe = getStripeClient();
        const session = await stripe.checkout.sessions.create({
          mode: "payment",
          payment_method_types: ["card"],
          customer: user.stripeCustomerId ?? undefined,
          customer_email: user.stripeCustomerId ? undefined : user.email,
          automatic_tax: { enabled: true },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "eur",
                unit_amount: pricing.grossAmountCents,
                tax_behavior: "inclusive",
                product_data: {
                  name: `LOCKDIN Commitment Cashback Pass — ${tier.toUpperCase()} (52 Weeks)`,
                },
              },
            },
          ],
          metadata: {
            lockdinUserId: user.id,
            commitmentPassId: pendingPass.id,
            commitmentTier: tier,
            kind: orderType,
          },
          success_url: successUrl,
          cancel_url: cancelUrl,
        });

        if (!session.url) {
          throw new Error("Stripe Checkout Session did not return a URL.");
        }
        externalPaymentId = session.id;
        checkoutUrl = session.url;
      }

      await db
        .update(commitmentPasses)
        .set({ externalPaymentId, updatedAt: new Date() })
        .where(eq(commitmentPasses.id, pendingPass.id));

      return NextResponse.json({
        ok: true,
        mockCompleted: false,
        provider: cfg.morProvider,
        checkoutUrl,
        commitmentPassId: pendingPass.id,
        externalId: externalPaymentId,
        pricing,
        rulesHash: contractSpec.rulesHash,
      });
    } catch (checkoutErr) {
      await db
        .update(commitmentPasses)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(commitmentPasses.id, pendingPass.id));
      throw checkoutErr;
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
