import Stripe from "stripe";
import { getConfig, isDevEnvironment, isHostedMode } from "../config";

let cachedStripe: Stripe | null = null;
let cachedStripeKey = "";

export function shouldUseMockStripe(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = getConfig(env);
  if (cfg.isProduction && cfg.appMode === "hosted") {
    if (cfg.mockStripe || !cfg.stripe.secretKey) {
      throw new Error(
        "MOCK_STRIPE and missing STRIPE_SECRET_KEY are strictly forbidden when APP_MODE=hosted in production."
      );
    }
    return false;
  }
  return cfg.mockStripe || !cfg.stripe.secretKey;
}

export function getStripeClient(): Stripe {
  const cfg = getConfig();
  if (!cfg.stripe.secretKey) {
    throw new Error("STRIPE_SECRET_KEY is not configured.");
  }
  if (!cachedStripe || cachedStripeKey !== cfg.stripe.secretKey) {
    cachedStripe = new Stripe(cfg.stripe.secretKey, {
      typescript: true,
    });
    cachedStripeKey = cfg.stripe.secretKey;
  }
  return cachedStripe;
}

export async function ensureStripeCustomer(params: {
  userId: string;
  email: string;
  displayName: string;
  existingCustomerId?: string | null;
}): Promise<{ customerId: string; mock: boolean }> {
  if (params.existingCustomerId) {
    return { customerId: params.existingCustomerId, mock: shouldUseMockStripe() };
  }

  if (shouldUseMockStripe()) {
    return {
      customerId: `cus_mock_${params.userId.replaceAll("-", "").slice(0, 16)}`,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const customer = await stripe.customers.create({
    email: params.email,
    name: params.displayName,
    metadata: { lockdinUserId: params.userId },
  });
  return { customerId: customer.id, mock: false };
}

/**
 * Creates a card-only SetupIntent for off-session monthly LIM billing.
 */
export async function createCardSetupIntent(params: {
  customerId: string;
  userId: string;
}): Promise<{ setupIntentId: string; clientSecret: string; mock: boolean }> {
  if (shouldUseMockStripe()) {
    const suffix = params.userId.replaceAll("-", "").slice(0, 12);
    return {
      setupIntentId: `seti_mock_${suffix}_${Date.now()}`,
      clientSecret: `seti_mock_secret_${suffix}_${Date.now()}`,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const intent = await stripe.setupIntents.create({
    customer: params.customerId,
    payment_method_types: ["card"],
    usage: "off_session",
    metadata: { lockdinUserId: params.userId },
  });

  if (!intent.client_secret) {
    throw new Error("Stripe SetupIntent did not return a client secret.");
  }

  return {
    setupIntentId: intent.id,
    clientSecret: intent.client_secret,
    mock: false,
  };
}

export async function getPaymentMethodCardFingerprint(
  paymentMethodId: string
): Promise<string | null> {
  if (shouldUseMockStripe()) {
    return `fp_mock_${paymentMethodId.slice(-10)}`;
  }

  const stripe = getStripeClient();
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
  return pm.card?.fingerprint ?? null;
}

/**
 * Verifies a succeeded card-only SetupIntent belongs to the expected Stripe customer
 * and LOCKDIN user before saving a payment method or fingerprint (RT-K04).
 */
export async function verifySucceededCardSetupIntent(params: {
  setupIntentId: string;
  expectedCustomerId: string;
  expectedUserId: string;
}): Promise<
  | { ok: true; paymentMethodId: string; fingerprint: string | null }
  | { ok: false; code: string; message: string }
> {
  const setupIntentId = params.setupIntentId.trim();
  if (!setupIntentId) {
    return { ok: false, code: "MISSING_SETUP_INTENT", message: "SetupIntent ID is required." };
  }

  if (shouldUseMockStripe()) {
    if (!setupIntentId.startsWith("seti_mock_")) {
      return {
        ok: false,
        code: "INVALID_SETUP_INTENT",
        message: "Mock mode requires a seti_mock_ SetupIntent ID.",
      };
    }
    const suffix = setupIntentId.slice(10).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 16) || "card";
    return {
      ok: true,
      paymentMethodId: `pm_mock_${suffix}`,
      fingerprint: `fp_mock_${setupIntentId.slice(-10)}`,
    };
  }

  const stripe = getStripeClient();
  try {
    const intent = await stripe.setupIntents.retrieve(setupIntentId, {
      expand: ["payment_method"],
    });

    if (intent.status !== "succeeded") {
      return {
        ok: false,
        code: "SETUP_INTENT_NOT_SUCCEEDED",
        message: `SetupIntent status is "${intent.status}", expected "succeeded".`,
      };
    }

    const intentCustomerId =
      typeof intent.customer === "string" ? intent.customer : intent.customer?.id ?? null;
    if (!intentCustomerId || intentCustomerId !== params.expectedCustomerId) {
      return {
        ok: false,
        code: "SETUP_INTENT_CUSTOMER_MISMATCH",
        message: "SetupIntent customer does not match caller.",
      };
    }

    if (intent.metadata?.lockdinUserId !== params.expectedUserId) {
      return {
        ok: false,
        code: "SETUP_INTENT_USER_MISMATCH",
        message: "SetupIntent metadata user does not match caller.",
      };
    }

    const pm = intent.payment_method;
    if (!pm || typeof pm === "string") {
      return {
        ok: false,
        code: "SETUP_INTENT_MISSING_PM",
        message: "SetupIntent did not expand a payment method object.",
      };
    }

    if (pm.type !== "card") {
      return {
        ok: false,
        code: "UNSUPPORTED_PAYMENT_METHOD",
        message: "Only card payment methods are accepted for LIM.",
      };
    }

    const pmCustomerId =
      typeof pm.customer === "string" ? pm.customer : pm.customer?.id ?? null;
    if (!pmCustomerId || pmCustomerId !== params.expectedCustomerId) {
      return {
        ok: false,
        code: "PAYMENT_METHOD_CUSTOMER_MISMATCH",
        message: "Payment method customer does not match caller.",
      };
    }

    return {
      ok: true,
      paymentMethodId: pm.id,
      fingerprint: pm.card?.fingerprint ?? null,
    };
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError) {
      return {
        ok: false,
        code: err.code ?? "STRIPE_ERROR",
        message: err.message,
      };
    }
    throw err;
  }
}

export type OffSessionChargeResult =
  | {
      ok: true;
      paymentIntentId: string;
      status: "succeeded";
      mock: boolean;
    }
  | {
      ok: false;
      paymentIntentId: string | null;
      failureCode: string;
      failureMessage: string;
      mock: boolean;
    };

export async function chargeOffSessionPaymentIntent(params: {
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  currency?: string;
  idempotencyKey: string;
  description: string;
  metadata: Record<string, string>;
}): Promise<OffSessionChargeResult> {
  const safeAmount = Math.trunc(params.amountCents);
  if (safeAmount <= 0) {
    throw new Error("Off-session charge amountCents must be positive.");
  }

  if (shouldUseMockStripe()) {
    if (params.paymentMethodId.startsWith("pm_mock_fail")) {
      return {
        ok: false,
        paymentIntentId: `pi_mock_fail_${Date.now()}`,
        failureCode: "card_declined",
        failureMessage: "Mock card declined for testing.",
        mock: true,
      };
    }
    return {
      ok: true,
      paymentIntentId: `pi_mock_${params.idempotencyKey.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40)}`,
      status: "succeeded",
      mock: true,
    };
  }

  const stripe = getStripeClient();
  try {
    const intent = await stripe.paymentIntents.create(
      {
        customer: params.customerId,
        payment_method: params.paymentMethodId,
        amount: safeAmount,
        currency: (params.currency ?? "EUR").toLowerCase(),
        confirm: true,
        off_session: true,
        payment_method_types: ["card"],
        description: params.description,
        metadata: params.metadata,
      },
      { idempotencyKey: params.idempotencyKey }
    );

    if (intent.status === "succeeded") {
      return {
        ok: true,
        paymentIntentId: intent.id,
        status: "succeeded",
        mock: false,
      };
    }

    return {
      ok: false,
      paymentIntentId: intent.id,
      failureCode: intent.last_payment_error?.code ?? intent.status,
      failureMessage:
        intent.last_payment_error?.message ?? `PaymentIntent status: ${intent.status}`,
      mock: false,
    };
  } catch (err) {
    if (err instanceof Stripe.errors.StripeCardError) {
      return {
        ok: false,
        paymentIntentId: err.payment_intent?.id ?? null,
        failureCode: err.code ?? "card_error",
        failureMessage: err.message,
        mock: false,
      };
    }
    if (err instanceof Stripe.errors.StripeError) {
      return {
        ok: false,
        paymentIntentId: null,
        failureCode: err.code ?? "stripe_error",
        failureMessage: err.message,
        mock: false,
      };
    }
    throw err;
  }
}

export async function createConnectExpressAccount(params: {
  userId: string;
  email: string;
  country?: string;
}): Promise<{ accountId: string; mock: boolean }> {
  if (shouldUseMockStripe()) {
    return {
      accountId: `acct_mock_${params.userId.replaceAll("-", "").slice(0, 16)}`,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const account = await stripe.accounts.create({
    type: "express",
    country: params.country ?? "DE",
    email: params.email,
    capabilities: {
      transfers: { requested: true },
    },
    metadata: { lockdinUserId: params.userId },
  });
  return { accountId: account.id, mock: false };
}

export async function createConnectOnboardingLink(params: {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}): Promise<{ url: string; mock: boolean }> {
  if (shouldUseMockStripe()) {
    return {
      url: `${params.returnUrl}?mock_connect=1&account=${encodeURIComponent(params.accountId)}`,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const link = await stripe.accountLinks.create({
    account: params.accountId,
    refresh_url: params.refreshUrl,
    return_url: params.returnUrl,
    type: "account_onboarding",
  });
  return { url: link.url, mock: false };
}

/**
 * Verifies live Stripe Connect Express payout readiness ([M-01]).
 */
export async function checkConnectPayoutsEnabled(accountId: string): Promise<{
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  mock: boolean;
}> {
  if (shouldUseMockStripe()) {
    const enabled =
      accountId.startsWith("acct_mock_") &&
      !accountId.includes("disabled") &&
      (isDevEnvironment() || !isHostedMode());
    return {
      payoutsEnabled: enabled,
      detailsSubmitted: enabled,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const account = await stripe.accounts.retrieve(accountId);
  return {
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    mock: false,
  };
}

export async function createStripeTransfer(params: {
  destinationAccountId: string;
  amountCents: number;
  currency?: string;
  idempotencyKey: string;
  metadata: Record<string, string>;
}): Promise<{ transferId: string; mock: boolean }> {
  const safeAmount = Math.trunc(params.amountCents);
  if (safeAmount <= 0) {
    throw new Error("Transfer amountCents must be positive.");
  }

  if (shouldUseMockStripe()) {
    return {
      transferId: `tr_mock_${params.idempotencyKey.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40)}`,
      mock: true,
    };
  }

  const stripe = getStripeClient();
  const transfer = await stripe.transfers.create(
    {
      amount: safeAmount,
      currency: (params.currency ?? "EUR").toLowerCase(),
      destination: params.destinationAccountId,
      metadata: params.metadata,
    },
    { idempotencyKey: params.idempotencyKey }
  );
  return { transferId: transfer.id, mock: false };
}

export async function createStripeRefund(params: {
  paymentIntentId: string;
  amountCents: number;
  idempotencyKey: string;
  reason?: "duplicate" | "fraudulent" | "requested_by_customer";
  metadata?: Record<string, string>;
}): Promise<{
  refundId: string;
  status: string | null;
  mock: boolean;
  metadata?: Record<string, string>;
}> {
  const safeAmount = Math.trunc(params.amountCents);
  if (safeAmount <= 0) {
    throw new Error("Refund amountCents must be positive.");
  }

  if (shouldUseMockStripe()) {
    return {
      refundId: `re_mock_${params.idempotencyKey.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40)}`,
      status: "succeeded",
      mock: true,
      ...(params.metadata ? { metadata: { ...params.metadata } } : {}),
    };
  }

  const stripe = getStripeClient();
  const refund = await stripe.refunds.create(
    {
      payment_intent: params.paymentIntentId,
      amount: safeAmount,
      reason: params.reason ?? "requested_by_customer",
      ...(params.metadata ? { metadata: params.metadata } : {}),
    },
    { idempotencyKey: params.idempotencyKey }
  );
  return { refundId: refund.id, status: refund.status ?? null, mock: false };
}

export function verifyStripeWebhookEvent(
  rawBody: string,
  signatureHeader: string | null
): Stripe.Event {
  const cfg = getConfig();
  if (!cfg.stripe.webhookSecret) {
    throw new Error("STRIPE_WEBHOOK_SECRET is not configured.");
  }
  if (!signatureHeader) {
    throw new Error("Missing Stripe-Signature header.");
  }
  const stripe = getStripeClient();
  return stripe.webhooks.constructEvent(rawBody, signatureHeader, cfg.stripe.webhookSecret);
}
