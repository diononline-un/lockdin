import type { SeasonPassProvider, User } from "../../db/schema";
import { getConfig } from "../config";
import { hmacSha256Hex, timingSafeCompare } from "../crypto";
import { getStripeClient } from "./stripe";

const PADDLE_SIGNATURE_TOLERANCE_SECONDS = 300; // ±5 minutes replay window [K-08]

export type SeasonPassProductTier = "solo" | "group";

export function getSeasonPassGrossPriceCents(tier: SeasonPassProductTier): number {
  const { stripe } = getConfig();
  return tier === "group" ? stripe.groupPassPriceEurCents : stripe.soloPassPriceEurCents;
}

/**
 * Verifies Paddle Billing webhook signatures with strict ±5-minute replay protection ([K-08]).
 * Header format: `ts=<unix_seconds>;h1=<hex_hmac>[;h1=<hex_hmac>...]`
 * Signed payload: `${ts}:${rawBody}` using HMAC-SHA256.
 */
export function verifyPaddleSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  nowMs = Date.now()
): boolean {
  if (!signatureHeader || !secret) return false;

  const parts = signatureHeader.split(";").map((part) => part.trim());
  let timestampStr: string | null = null;
  const signatures: string[] = [];

  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (key === "ts" && !timestampStr) {
      timestampStr = value;
    } else if (key === "h1" && /^[0-9a-fA-F]{64}$/.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }

  if (!timestampStr || !/^\d+$/.test(timestampStr) || signatures.length === 0) {
    return false;
  }

  const ts = Number(timestampStr);
  if (!Number.isSafeInteger(ts) || ts <= 0) {
    return false;
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - ts) > PADDLE_SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }

  const expectedHex = hmacSha256Hex(secret, `${ts}:${rawBody}`).toLowerCase();
  return signatures.some((sig) => timingSafeCompare(expectedHex, sig));
}

export interface MorAmountBreakdown {
  grossAmountCents: number;
  vatAmountCents: number;
  morFeeCents: number;
  netAmountCents: number;
}

/**
 * Computes true MoR invoice breakdown from actual webhook subtotal/tax/fee values.
 * Only falls back to standard 19% VAT extraction when provider omits both tax and subtotal (e.g. mock).
 */
export function computeTrueMorAmounts(params: {
  grossAmountCents: number;
  subtotalCents?: number | null;
  vatAmountCents?: number | null;
  morFeeCents?: number | null;
}): MorAmountBreakdown {
  const gross = Math.max(0, Math.trunc(params.grossAmountCents));
  const morFee = Math.max(0, Math.trunc(params.morFeeCents ?? 0));

  let vat = 0;
  if (typeof params.vatAmountCents === "number" && Number.isFinite(params.vatAmountCents)) {
    vat = Math.max(0, Math.trunc(params.vatAmountCents));
  } else if (
    typeof params.subtotalCents === "number" &&
    Number.isFinite(params.subtotalCents)
  ) {
    vat = Math.max(0, gross - Math.trunc(params.subtotalCents));
  } else {
    // Fallback only when provider payload omits tax breakdown (e.g. local mock checkout).
    vat = Math.max(0, gross - Math.round((gross * 100) / 119));
  }

  const net = Math.max(0, gross - vat - morFee);

  return {
    grossAmountCents: gross,
    vatAmountCents: vat,
    morFeeCents: morFee,
    netAmountCents: net,
  };
}

export interface SeasonPassCheckoutResult {
  provider: SeasonPassProvider;
  checkoutUrl: string;
  externalId: string;
  grossAmountCents: number;
  currency: "EUR";
  mock: boolean;
}

export async function createSeasonPassCheckout(params: {
  user: Pick<User, "id" | "email" | "displayName" | "stripeCustomerId">;
  tier: SeasonPassProductTier;
  successUrl: string;
  cancelUrl: string;
}): Promise<SeasonPassCheckoutResult> {
  const cfg = getConfig();
  const grossAmountCents = getSeasonPassGrossPriceCents(params.tier);

  if (cfg.morProvider === "mock") {
    if (cfg.isProduction && cfg.appMode === "hosted") {
      throw new Error(
        "MOR_PROVIDER=mock is strictly forbidden when APP_MODE=hosted in production."
      );
    }
    const mockId = `mock_pass_${params.tier}_${Date.now()}`;
    return {
      provider: "mock",
      checkoutUrl: `${params.successUrl}?mock_pass=1&tier=${params.tier}&ref=${encodeURIComponent(mockId)}`,
      externalId: mockId,
      grossAmountCents,
      currency: "EUR",
      mock: true,
    };
  }

  if (cfg.morProvider === "paddle") {
    const priceId =
      params.tier === "group" ? cfg.paddle.groupPriceId : cfg.paddle.soloPriceId;
    if (!cfg.paddle.apiKey || !priceId) {
      throw new Error("Paddle MoR configuration is incomplete.");
    }

    const res = await fetch("https://api.paddle.com/transactions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.paddle.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [{ price_id: priceId, quantity: 1 }],
        custom_data: {
          lockdinUserId: params.user.id,
          tier: params.tier,
        },
        checkout: {
          url: params.successUrl,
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

    return {
      provider: "paddle",
      checkoutUrl: url,
      externalId: txId,
      grossAmountCents,
      currency: "EUR",
      mock: false,
    };
  }

  // `stripe_managed` (Stripe Tax / Managed Payments)
  const stripe = getStripeClient();
  const productName =
    params.tier === "group"
      ? "LOCKDIN Group Season Pass (1 Year, up to 8 guests)"
      : "LOCKDIN Solo Season Pass (1 Year)";

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer: params.user.stripeCustomerId ?? undefined,
    customer_email: params.user.stripeCustomerId ? undefined : params.user.email,
    automatic_tax: { enabled: true },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "eur",
          unit_amount: grossAmountCents,
          tax_behavior: "inclusive",
          product_data: {
            name: productName,
          },
        },
      },
    ],
    metadata: {
      lockdinUserId: params.user.id,
      tier: params.tier,
      kind: params.tier === "group" ? "season_pass_group" : "season_pass_solo",
    },
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
  });

  if (!session.url) {
    throw new Error("Stripe Checkout Session did not return a URL.");
  }

  return {
    provider: "stripe_managed",
    checkoutUrl: session.url,
    externalId: session.id,
    grossAmountCents,
    currency: "EUR",
    mock: false,
  };
}
