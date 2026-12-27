import { getConfig, isSafeHttpsExternalUrl, type EscrowProviderId } from "../config";
import { hmacSha256Hex, timingSafeCompare } from "../crypto";
import {
  chargeOffSessionPaymentIntent,
  checkConnectPayoutsEnabled,
  createConnectOnboardingLink,
  createStripeRefund,
  createStripeTransfer,
  ensureStripeCustomer,
  verifyStripeWebhookEvent,
} from "./stripe";

export type { EscrowProviderId };
export type EscrowKycLevel = "none" | "light" | "regular";
export type EscrowTxStatus = "settled" | "pending" | "failed";

export interface EscrowAdapter {
  readonly provider: EscrowProviderId;
  ensureUserAndWallet(input: {
    userId: string;
    email: string;
    displayName: string;
    currency: string;
  }): Promise<{ escrowUserId: string; escrowWalletId: string; kycLevel: EscrowKycLevel }>;
  createKycOnboardingUrl(input: {
    escrowUserId: string;
    returnUrl: string;
  }): Promise<{ url: string; sessionId: string }>;
  ensurePactPotWallet(input: {
    pactId: string;
    ownerEscrowUserId: string;
    title: string;
    currency: string;
  }): Promise<{ potWalletId: string }>;
  collectIntoPot(input: {
    fromEscrowUserId: string;
    toPotWalletId: string;
    principalCents: number;
    feeCents: number;
    currency: string;
    idempotencyKey: string;
    /** Required by StripeEscrowAdapter when charging off-session cards. */
    customerId?: string;
    paymentMethodId?: string;
    description?: string;
  }): Promise<{ payInId: string; status: EscrowTxStatus; errorMessage?: string }>;
  payoutWinnerFromPot(input: {
    fromPotWalletId: string;
    toEscrowUserId: string;
    toEscrowWalletId: string;
    bankAccountId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{
    transferId: string;
    payoutId: string;
    status: EscrowTxStatus;
    errorMessage?: string;
  }>;
  refundFromPot(input: {
    payInId: string;
    authorEscrowUserId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: EscrowTxStatus; errorMessage?: string }>;
  verifyWebhookSignature(
    rawBody: string,
    headers: Headers
  ): { valid: boolean; reason?: string };
  resolveWebhookEvent(input: {
    eventType: string;
    resourceId: string;
  }): Promise<{
    escrowUserId?: string;
    kycLevel?: EscrowKycLevel;
    payInId?: string;
    amountCents?: number;
  }>;
}

const PROVIDER_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function assertValidProviderId(rawId: string, label: string): string {
  const trimmed = rawId.trim();
  if (!PROVIDER_ID_REGEX.test(trimmed)) {
    throw new Error(`INVALID_PROVIDER_ID: ${label}`);
  }
  return trimmed;
}

function assertPositiveIntCents(amountCents: number, label: string): number {
  const safe = Math.trunc(amountCents);
  if (!Number.isSafeInteger(safe) || safe <= 0) {
    throw new Error(`${label} must be a positive integer in cents.`);
  }
  return safe;
}

function assertNonNegativeIntCents(amountCents: number, label: string): number {
  const safe = Math.trunc(amountCents);
  if (!Number.isSafeInteger(safe) || safe < 0) {
    throw new Error(`${label} must be a non-negative integer in cents.`);
  }
  return safe;
}

function splitDisplayName(displayName: string): { firstName: string; lastName: string } {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "LOCKDIN", lastName: "Member" };
  if (parts.length === 1) return { firstName: parts[0].slice(0, 100), lastName: "Member" };
  return {
    firstName: parts[0].slice(0, 100),
    lastName: parts.slice(1).join(" ").slice(0, 100),
  };
}

function mapMangopayStatus(status: string | undefined): EscrowTxStatus {
  const upper = status?.toUpperCase();
  if (upper === "SUCCEEDED") return "settled";
  if (upper === "CREATED") return "pending";
  return "failed";
}

function mapMangopayKycLevel(level: string | undefined): EscrowKycLevel {
  const upper = level?.toUpperCase();
  if (upper === "REGULAR") return "regular";
  if (upper === "LIGHT") return "light";
  return "none";
}

function verifyHmacHexHeader(
  rawBody: string,
  secret: string | null,
  headerValue: string | null
): { valid: boolean; reason?: string } {
  if (!secret) {
    return { valid: false, reason: "WEBHOOK_SECRET_NOT_CONFIGURED" };
  }
  if (!headerValue) {
    return { valid: false, reason: "MISSING_SIGNATURE_HEADER" };
  }
  const normalized = headerValue
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    return { valid: false, reason: "MALFORMED_SIGNATURE_HEADER" };
  }
  const expected = hmacSha256Hex(secret, rawBody).toLowerCase();
  if (!timingSafeCompare(expected, normalized)) {
    return { valid: false, reason: "INVALID_SIGNATURE" };
  }
  return { valid: true };
}

/**
 * Regulated EU Escrow Adapter — Mangopay v2.01 REST API.
 * Enforces Basic Auth, `Idempotency-Key` on every mutating call, Fees split to
 * `MANGOPAY_FEES_WALLET_ID`, `KYCLevel === "REGULAR"` guard prior to bank payouts,
 * and constant-time HMAC-SHA256 webhook signature verification.
 */
export class MangopayEscrowAdapter implements EscrowAdapter {
  readonly provider = "mangopay" as const;

  private getCredentials(): {
    baseUrl: string;
    authHeader: string;
    feesWalletId: string;
    webhookSecret: string | null;
  } {
    const cfg = getConfig().mangopay;
    if (!cfg.clientId || !cfg.apiKey || !cfg.feesWalletId) {
      throw new Error(
        "Mangopay configuration incomplete (MANGOPAY_CLIENT_ID, MANGOPAY_API_KEY, MANGOPAY_FEES_WALLET_ID)."
      );
    }
    const host =
      cfg.env === "production"
        ? "https://api.mangopay.com"
        : "https://api.sandbox.mangopay.com";
    const baseUrl = `${host}/v2.01/${encodeURIComponent(cfg.clientId)}`;
    const token = Buffer.from(`${cfg.clientId}:${cfg.apiKey}`, "utf8").toString("base64");
    return {
      baseUrl,
      authHeader: `Basic ${token}`,
      feesWalletId: cfg.feesWalletId,
      webhookSecret: cfg.webhookSecret,
    };
  }

  private async request<T>(params: {
    method: "GET" | "POST";
    path: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }): Promise<T> {
    const creds = this.getCredentials();
    const headers: Record<string, string> = {
      Authorization: creds.authHeader,
      Accept: "application/json",
    };
    if (params.method === "POST") {
      headers["Content-Type"] = "application/json";
      if (!params.idempotencyKey) {
        throw new Error(`Mangopay POST ${params.path} requires an Idempotency-Key.`);
      }
      headers["Idempotency-Key"] = params.idempotencyKey;
    }

    const res = await fetch(`${creds.baseUrl}${params.path}`, {
      method: params.method,
      headers,
      body: params.body ? JSON.stringify(params.body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Mangopay API ${params.method} ${params.path} failed (${res.status}): ${text.slice(0, 240)}`
      );
    }
    return JSON.parse(text) as T;
  }

  async ensureUserAndWallet(input: {
    userId: string;
    email: string;
    displayName: string;
    currency: string;
  }): Promise<{ escrowUserId: string; escrowWalletId: string; kycLevel: EscrowKycLevel }> {
    const { firstName, lastName } = splitDisplayName(input.displayName);
    const currency = input.currency.toUpperCase();

    const user = await this.request<{ Id: string; KYCLevel?: string }>({
      method: "POST",
      path: "/users/natural",
      idempotencyKey: `mp_user_${input.userId}`,
      body: {
        Email: input.email,
        FirstName: firstName,
        LastName: lastName,
        // Placeholder timestamp updated during live KYC onboarding before REGULAR level.
        Birthday: 946684800,
        Nationality: "DE",
        CountryOfResidence: "DE",
        UserCategory: "OWNER",
        TermsAndConditionsAccepted: true,
        Tag: `lockdin_user:${input.userId}`,
      },
    });

    const wallet = await this.request<{ Id: string }>({
      method: "POST",
      path: "/wallets",
      idempotencyKey: `mp_wallet_${input.userId}_${currency}`,
      body: {
        Owners: [user.Id],
        Description: `LOCKDIN Member Wallet (${input.userId.slice(0, 8)})`,
        Currency: currency,
        Tag: `lockdin_user_wallet:${input.userId}`,
      },
    });

    return {
      escrowUserId: user.Id,
      escrowWalletId: wallet.Id,
      kycLevel: mapMangopayKycLevel(user.KYCLevel),
    };
  }

  async createKycOnboardingUrl(input: {
    escrowUserId: string;
    returnUrl: string;
  }): Promise<{ url: string; sessionId: string }> {
    const safeUserId = assertValidProviderId(input.escrowUserId, "escrowUserId");
    const doc = await this.request<{ Id: string }>({
      method: "POST",
      path: `/users/${encodeURIComponent(safeUserId)}/kyc/documents`,
      idempotencyKey: `mp_kyc_${safeUserId}_${Date.now()}`,
      body: {
        Type: "IDENTITY_PROOF",
        Tag: `lockdin_kyc:${safeUserId}`,
      },
    });

    const sep = input.returnUrl.includes("?") ? "&" : "?";
    return {
      url: `${input.returnUrl}${sep}escrow_kyc_doc=${encodeURIComponent(doc.Id)}&provider=mangopay`,
      sessionId: doc.Id,
    };
  }

  async ensurePactPotWallet(input: {
    pactId: string;
    ownerEscrowUserId: string;
    title: string;
    currency: string;
  }): Promise<{ potWalletId: string }> {
    const currency = input.currency.toUpperCase();
    const wallet = await this.request<{ Id: string }>({
      method: "POST",
      path: "/wallets",
      idempotencyKey: `mp_pot_${input.pactId}_${currency}`,
      body: {
        Owners: [input.ownerEscrowUserId],
        Description: `LOCKDIN Pact Pot: ${input.title}`.slice(0, 255),
        Currency: currency,
        Tag: `lockdin_pact_pot:${input.pactId}`,
      },
    });
    return { potWalletId: wallet.Id };
  }

  async collectIntoPot(input: {
    fromEscrowUserId: string;
    toPotWalletId: string;
    principalCents: number;
    feeCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{ payInId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const principal = assertPositiveIntCents(input.principalCents, "principalCents");
    const fee = assertNonNegativeIntCents(input.feeCents, "feeCents");
    const total = principal + fee;
    const currency = input.currency.toUpperCase();
    const { feesWalletId } = this.getCredentials();

    try {
      const payIn = await this.request<{
        Id: string;
        Status?: string;
        ResultMessage?: string;
      }>({
        method: "POST",
        path: "/payins/card/direct",
        idempotencyKey: input.idempotencyKey,
        body: {
          AuthorId: input.fromEscrowUserId,
          CreditedWalletId: input.toPotWalletId,
          DebitedFunds: { Currency: currency, Amount: total },
          Fees: { Currency: currency, Amount: fee },
          StatementDescriptor: "LOCKDIN",
          Tag: `fees_wallet:${feesWalletId};principal:${principal};fee:${fee}`,
        },
      });

      const status = mapMangopayStatus(payIn.Status);
      return {
        payInId: payIn.Id,
        status,
        ...(status === "failed" && payIn.ResultMessage
          ? { errorMessage: payIn.ResultMessage }
          : {}),
      };
    } catch (err) {
      return {
        payInId: "",
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Mangopay PayIn failed.",
      };
    }
  }

  async payoutWinnerFromPot(input: {
    fromPotWalletId: string;
    toEscrowUserId: string;
    toEscrowWalletId: string;
    bankAccountId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{
    transferId: string;
    payoutId: string;
    status: EscrowTxStatus;
    errorMessage?: string;
  }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");
    const currency = input.currency.toUpperCase();

    const safeUserId = assertValidProviderId(input.toEscrowUserId, "toEscrowUserId");
    // Regulatory guard: refuse bank payouts unless recipient completed REGULAR KYC.
    const recipient = await this.request<{ Id: string; KYCLevel?: string }>({
      method: "GET",
      path: `/users/${encodeURIComponent(safeUserId)}`,
    });
    if (recipient.KYCLevel?.toUpperCase() !== "REGULAR") {
      return {
        transferId: "",
        payoutId: "",
        status: "failed",
        errorMessage: `MANGOPAY_KYC_REGULAR_REQUIRED (current: ${recipient.KYCLevel ?? "NONE"})`,
      };
    }

    const transfer = await this.request<{
      Id: string;
      Status?: string;
      ResultMessage?: string;
    }>({
      method: "POST",
      path: "/transfers",
      idempotencyKey: `${input.idempotencyKey}:transfer`,
      body: {
        AuthorId: input.toEscrowUserId,
        DebitedWalletId: input.fromPotWalletId,
        CreditedWalletId: input.toEscrowWalletId,
        DebitedFunds: { Currency: currency, Amount: amount },
        Fees: { Currency: currency, Amount: 0 },
        Tag: `lockdin_payout_transfer:${input.idempotencyKey}`,
      },
    });

    const transferStatus = mapMangopayStatus(transfer.Status);
    if (transferStatus === "failed") {
      return {
        transferId: transfer.Id,
        payoutId: "",
        status: "failed",
        errorMessage: transfer.ResultMessage ?? "Mangopay transfer failed.",
      };
    }

    const payout = await this.request<{
      Id: string;
      Status?: string;
      ResultMessage?: string;
    }>({
      method: "POST",
      path: "/payouts/bankwire",
      idempotencyKey: `${input.idempotencyKey}:payout`,
      body: {
        AuthorId: input.toEscrowUserId,
        DebitedWalletId: input.toEscrowWalletId,
        BankAccountId: input.bankAccountId,
        DebitedFunds: { Currency: currency, Amount: amount },
        Fees: { Currency: currency, Amount: 0 },
        BankWireRef: "LOCKDIN",
        Tag: `lockdin_bank_payout:${input.idempotencyKey}`,
      },
    });

    const payoutStatus = mapMangopayStatus(payout.Status);
    return {
      transferId: transfer.Id,
      payoutId: payout.Id,
      status: payoutStatus,
      ...(payoutStatus === "failed" && payout.ResultMessage
        ? { errorMessage: payout.ResultMessage }
        : {}),
    };
  }

  async refundFromPot(input: {
    payInId: string;
    authorEscrowUserId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");
    const currency = input.currency.toUpperCase();

    const safePayInId = assertValidProviderId(input.payInId, "payInId");

    try {
      const refund = await this.request<{
        Id: string;
        Status?: string;
        ResultMessage?: string;
      }>({
        method: "POST",
        path: `/payins/${encodeURIComponent(safePayInId)}/refunds`,
        idempotencyKey: input.idempotencyKey,
        body: {
          AuthorId: input.authorEscrowUserId,
          DebitedFunds: { Currency: currency, Amount: amount },
          Fees: { Currency: currency, Amount: 0 },
          ...(input.metadata ? { Tag: JSON.stringify(input.metadata).slice(0, 255) } : {}),
        },
      });
      const status = mapMangopayStatus(refund.Status);
      return {
        refundId: refund.Id,
        status,
        ...(status === "failed" && refund.ResultMessage
          ? { errorMessage: refund.ResultMessage }
          : {}),
      };
    } catch (err) {
      return {
        refundId: "",
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Mangopay refund failed.",
      };
    }
  }

  verifyWebhookSignature(
    rawBody: string,
    headers: Headers
  ): { valid: boolean; reason?: string } {
    const secret = getConfig().mangopay.webhookSecret;
    const signature =
      headers.get("x-mangopay-signature") ?? headers.get("mangopay-signature");
    return verifyHmacHexHeader(rawBody, secret, signature);
  }

  async resolveWebhookEvent(input: {
    eventType: string;
    resourceId: string;
  }): Promise<{
    escrowUserId?: string;
    kycLevel?: EscrowKycLevel;
    payInId?: string;
    amountCents?: number;
  }> {
    const upper = input.eventType.trim().toUpperCase();
    const id = assertValidProviderId(input.resourceId, "resourceId");

    if (upper.startsWith("KYC_")) {
      const doc = await this.request<{
        UserId?: string;
        Status?: string;
        KYCLevel?: string;
      }>({
        method: "GET",
        path: `/kyc/documents/${encodeURIComponent(id)}`,
      });
      const docStatus = doc.Status?.toUpperCase();
      let kycLevel: EscrowKycLevel | undefined;
      if (doc.KYCLevel) {
        kycLevel = mapMangopayKycLevel(doc.KYCLevel);
      } else if (docStatus === "VALIDATED") {
        kycLevel = "regular";
      } else if (docStatus === "VALIDATION_ASKED") {
        kycLevel = "light";
      } else if (docStatus === "REFUSED" || docStatus === "OUT_OF_DATE" || docStatus === "CREATED") {
        kycLevel = "none";
      }
      return {
        ...(doc.UserId ? { escrowUserId: doc.UserId } : {}),
        ...(kycLevel ? { kycLevel } : {}),
      };
    }

    if (upper.includes("REFUND")) {
      const ref = await this.request<{
        InitialTransactionId?: string;
        DebitedFunds?: { Amount?: number };
      }>({
        method: "GET",
        path: `/refunds/${encodeURIComponent(id)}`,
      });
      return {
        ...(ref.InitialTransactionId ? { payInId: ref.InitialTransactionId } : {}),
        ...(typeof ref.DebitedFunds?.Amount === "number" && Number.isFinite(ref.DebitedFunds.Amount)
          ? { amountCents: Math.trunc(ref.DebitedFunds.Amount) }
          : {}),
      };
    }

    if (upper.includes("DISPUTE")) {
      const disp = await this.request<{
        InitialTransactionId?: string;
        DisputedFunds?: { Amount?: number };
      }>({
        method: "GET",
        path: `/disputes/${encodeURIComponent(id)}`,
      });
      return {
        ...(disp.InitialTransactionId ? { payInId: disp.InitialTransactionId } : {}),
        ...(typeof disp.DisputedFunds?.Amount === "number" &&
        Number.isFinite(disp.DisputedFunds.Amount)
          ? { amountCents: Math.trunc(disp.DisputedFunds.Amount) }
          : {}),
      };
    }

    return {};
  }
}

/**
 * Regulated EU Escrow Adapter — Lemonway REST v2 client.
 */
export class LemonwayEscrowAdapter implements EscrowAdapter {
  readonly provider = "lemonway" as const;

  private getCredentials(): {
    baseUrl: string;
    apiKey: string;
    accountId: string;
    webhookSecret: string | null;
  } {
    const appCfg = getConfig();
    const cfg = appCfg.lemonway;
    if (!cfg.apiUrl || !cfg.apiKey || !cfg.accountId) {
      throw new Error(
        "Lemonway configuration incomplete (LEMONWAY_API_URL, LEMONWAY_API_KEY, LEMONWAY_ACCOUNT_ID)."
      );
    }
    const baseUrl = cfg.apiUrl.trim().replace(/\/+$/, "");
    if (!isSafeHttpsExternalUrl(baseUrl)) {
      throw new Error(
        "LEMONWAY_API_URL must use https:// and must not target localhost, loopback, or private IP addresses."
      );
    }
    return {
      baseUrl,
      apiKey: cfg.apiKey,
      accountId: cfg.accountId,
      webhookSecret: cfg.webhookSecret,
    };
  }

  private async request<T>(params: {
    method: "GET" | "POST";
    path: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }): Promise<T> {
    const creds = this.getCredentials();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${creds.apiKey}`,
      Accept: "application/json",
    };
    if (params.method === "POST") {
      headers["Content-Type"] = "application/json";
      if (!params.idempotencyKey) {
        throw new Error(`Lemonway POST ${params.path} requires an Idempotency-Key.`);
      }
      headers["Idempotency-Key"] = params.idempotencyKey;
    }

    const res = await fetch(`${creds.baseUrl}${params.path}`, {
      method: params.method,
      headers,
      body: params.body ? JSON.stringify(params.body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Lemonway API ${params.method} ${params.path} failed (${res.status}): ${text.slice(0, 240)}`
      );
    }
    return JSON.parse(text) as T;
  }

  private mapStatus(status: number | string | undefined): EscrowTxStatus {
    if (status === 3 || status === "3" || String(status).toUpperCase() === "SUCCEEDED") {
      return "settled";
    }
    if (status === 0 || status === "0" || String(status).toUpperCase() === "PENDING") {
      return "pending";
    }
    return "failed";
  }

  async ensureUserAndWallet(input: {
    userId: string;
    email: string;
    displayName: string;
    currency: string;
  }): Promise<{ escrowUserId: string; escrowWalletId: string; kycLevel: EscrowKycLevel }> {
    const { firstName, lastName } = splitDisplayName(input.displayName);
    const { accountId } = this.getCredentials();
    const walletRef = `ld_${input.userId.replaceAll("-", "").slice(0, 24)}`;

    const res = await this.request<{ account?: { id?: string; kycStatus?: number } }>({
      method: "POST",
      path: "/v2/accounts/individual",
      idempotencyKey: `lw_user_${input.userId}`,
      body: {
        parentAccountId: accountId,
        accountId: walletRef,
        email: input.email,
        firstName,
        lastName,
        currency: input.currency.toUpperCase(),
      },
    });

    const createdId = res.account?.id ?? walletRef;
    const kycLevel: EscrowKycLevel = res.account?.kycStatus === 6 ? "regular" : "none";
    return {
      escrowUserId: createdId,
      escrowWalletId: createdId,
      kycLevel,
    };
  }

  async createKycOnboardingUrl(input: {
    escrowUserId: string;
    returnUrl: string;
  }): Promise<{ url: string; sessionId: string }> {
    const safeUserId = assertValidProviderId(input.escrowUserId, "escrowUserId");
    const res = await this.request<{ id?: string; url?: string }>({
      method: "POST",
      path: `/v2/accounts/${encodeURIComponent(safeUserId)}/kyc/session`,
      idempotencyKey: `lw_kyc_${safeUserId}_${Date.now()}`,
      body: { returnUrl: input.returnUrl },
    });
    if (!res.url || !res.id) {
      throw new Error("Lemonway KYC session response missing url or id.");
    }
    return { url: res.url, sessionId: res.id };
  }

  async ensurePactPotWallet(input: {
    pactId: string;
    ownerEscrowUserId: string;
    title: string;
    currency: string;
  }): Promise<{ potWalletId: string }> {
    const { accountId } = this.getCredentials();
    const potRef = `pot_${input.pactId.replaceAll("-", "").slice(0, 24)}`;

    const res = await this.request<{ account?: { id?: string } }>({
      method: "POST",
      path: "/v2/accounts/technical",
      idempotencyKey: `lw_pot_${input.pactId}`,
      body: {
        parentAccountId: accountId,
        ownerAccountId: input.ownerEscrowUserId,
        accountId: potRef,
        label: `LOCKDIN Pact: ${input.title}`.slice(0, 120),
        currency: input.currency.toUpperCase(),
      },
    });

    return { potWalletId: res.account?.id ?? potRef };
  }

  async collectIntoPot(input: {
    fromEscrowUserId: string;
    toPotWalletId: string;
    principalCents: number;
    feeCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{ payInId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const principal = assertPositiveIntCents(input.principalCents, "principalCents");
    const fee = assertNonNegativeIntCents(input.feeCents, "feeCents");
    const { accountId } = this.getCredentials();

    try {
      const res = await this.request<{
        transaction?: { id?: string | number; status?: number | string };
      }>({
        method: "POST",
        path: "/v2/moneyins/card/direct",
        idempotencyKey: input.idempotencyKey,
        body: {
          accountId: input.toPotWalletId,
          payerAccountId: input.fromEscrowUserId,
          commissionAccountId: accountId,
          totalAmount: principal + fee,
          commissionAmount: fee,
          currency: input.currency.toUpperCase(),
          reference: input.idempotencyKey,
        },
      });
      return {
        payInId: String(res.transaction?.id ?? ""),
        status: this.mapStatus(res.transaction?.status),
      };
    } catch (err) {
      return {
        payInId: "",
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Lemonway money-in failed.",
      };
    }
  }

  async payoutWinnerFromPot(input: {
    fromPotWalletId: string;
    toEscrowUserId: string;
    toEscrowWalletId: string;
    bankAccountId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{
    transferId: string;
    payoutId: string;
    status: EscrowTxStatus;
    errorMessage?: string;
  }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");
    const safeUserId = assertValidProviderId(input.toEscrowUserId, "toEscrowUserId");

    // HOCH-02: Live KYC verification before initiating P2P transfer or bank payout.
    const accountRes = await this.request<{
      account?: { kycStatus?: number; status?: number };
      kycStatus?: number;
      status?: number;
    }>({
      method: "GET",
      path: `/v2/accounts/${encodeURIComponent(safeUserId)}`,
    });
    const effectiveKyc =
      accountRes.account?.kycStatus ??
      accountRes.kycStatus ??
      accountRes.account?.status ??
      accountRes.status;
    if (effectiveKyc !== 6) {
      return {
        transferId: "",
        payoutId: "",
        status: "failed",
        errorMessage: "LEMONWAY_KYC_REGULAR_REQUIRED",
      };
    }

    const p2p = await this.request<{
      transaction?: { id?: string | number; status?: number | string };
    }>({
      method: "POST",
      path: "/v2/p2p",
      idempotencyKey: `${input.idempotencyKey}:p2p`,
      body: {
        debitAccountId: input.fromPotWalletId,
        creditAccountId: input.toEscrowWalletId,
        amount,
        currency: input.currency.toUpperCase(),
        comment: `LOCKDIN payout ${safeUserId}`,
      },
    });

    const p2pStatus = this.mapStatus(p2p.transaction?.status);
    if (p2pStatus === "failed") {
      return {
        transferId: String(p2p.transaction?.id ?? ""),
        payoutId: "",
        status: "failed",
        errorMessage: "Lemonway P2P transfer failed.",
      };
    }

    const moneyOut = await this.request<{
      transaction?: { id?: string | number; status?: number | string };
    }>({
      method: "POST",
      path: "/v2/moneyouts/bankwire",
      idempotencyKey: `${input.idempotencyKey}:moneyout`,
      body: {
        accountId: input.toEscrowWalletId,
        ibanId: input.bankAccountId,
        totalAmount: amount,
        commissionAmount: 0,
        currency: input.currency.toUpperCase(),
      },
    });

    return {
      transferId: String(p2p.transaction?.id ?? ""),
      payoutId: String(moneyOut.transaction?.id ?? ""),
      status: this.mapStatus(moneyOut.transaction?.status),
    };
  }

  async refundFromPot(input: {
    payInId: string;
    authorEscrowUserId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");

    const safePayInId = assertValidProviderId(input.payInId, "payInId");

    try {
      const res = await this.request<{
        transaction?: { id?: string | number; status?: number | string };
      }>({
        method: "POST",
        path: `/v2/moneyins/${encodeURIComponent(safePayInId)}/refund`,
        idempotencyKey: input.idempotencyKey,
        body: {
          amountToRefund: amount,
          comment: input.metadata ? JSON.stringify(input.metadata).slice(0, 140) : "LOCKDIN refund",
          currency: input.currency.toUpperCase(),
          authorAccountId: input.authorEscrowUserId,
        },
      });
      return {
        refundId: String(res.transaction?.id ?? ""),
        status: this.mapStatus(res.transaction?.status),
      };
    } catch (err) {
      return {
        refundId: "",
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Lemonway refund failed.",
      };
    }
  }

  verifyWebhookSignature(
    rawBody: string,
    headers: Headers
  ): { valid: boolean; reason?: string } {
    const secret = getConfig().lemonway.webhookSecret;
    const signature =
      headers.get("x-lemonway-signature") ?? headers.get("lemonway-signature");
    return verifyHmacHexHeader(rawBody, secret, signature);
  }

  async resolveWebhookEvent(input: {
    eventType: string;
    resourceId: string;
  }): Promise<{
    escrowUserId?: string;
    kycLevel?: EscrowKycLevel;
    payInId?: string;
    amountCents?: number;
  }> {
    const upper = input.eventType.trim().toUpperCase();
    const id = assertValidProviderId(input.resourceId, "resourceId");

    if (upper.startsWith("KYC_")) {
      const res = await this.request<{
        account?: { id?: string; kycStatus?: number; status?: number };
        id?: string;
        kycStatus?: number;
        status?: number;
      }>({
        method: "GET",
        path: `/v2/accounts/${encodeURIComponent(id)}`,
      });
      const kycCode =
        res.account?.kycStatus ?? res.kycStatus ?? res.account?.status ?? res.status;
      const kycLevel: EscrowKycLevel | undefined =
        kycCode === 6
          ? "regular"
          : kycCode === 5
            ? "light"
            : typeof kycCode === "number"
              ? "none"
              : undefined;
      const escrowUserId = res.account?.id ?? res.id;
      return {
        ...(escrowUserId ? { escrowUserId } : {}),
        ...(kycLevel ? { kycLevel } : {}),
      };
    }

    if (
      upper.includes("REFUND") ||
      upper.includes("DISPUTE") ||
      upper.includes("PAYIN") ||
      upper.includes("PAYOUT") ||
      upper.includes("TRANSFER")
    ) {
      const res = await this.request<{
        transaction?: {
          id?: string | number;
          initialTransactionId?: string | number;
          amount?: number;
          totalAmount?: number;
          accountId?: string;
        };
        id?: string | number;
        initialTransactionId?: string | number;
        amount?: number;
        totalAmount?: number;
        accountId?: string;
      }>({
        method: "GET",
        path: `/v2/transactions/${encodeURIComponent(id)}`,
      });
      const tx = res.transaction;
      const rawPayIn = tx?.initialTransactionId ?? res.initialTransactionId ?? tx?.id ?? res.id;
      const rawAmt = tx?.totalAmount ?? tx?.amount ?? res.totalAmount ?? res.amount;
      const escrowUserId = tx?.accountId ?? res.accountId;
      return {
        ...(escrowUserId ? { escrowUserId } : {}),
        ...(rawPayIn !== undefined && rawPayIn !== null && String(rawPayIn).trim()
          ? { payInId: String(rawPayIn).trim() }
          : {}),
        ...(typeof rawAmt === "number" && Number.isFinite(rawAmt)
          ? { amountCents: Math.trunc(rawAmt) }
          : {}),
      };
    }

    return {};
  }
}

/**
 * Stripe Escrow Adapter — delegates cleanly to `src/lib/payments/stripe.ts`.
 */
export class StripeEscrowAdapter implements EscrowAdapter {
  readonly provider = "stripe" as const;

  async ensureUserAndWallet(input: {
    userId: string;
    email: string;
    displayName: string;
    currency: string;
  }): Promise<{ escrowUserId: string; escrowWalletId: string; kycLevel: EscrowKycLevel }> {
    const customer = await ensureStripeCustomer({
      userId: input.userId,
      email: input.email,
      displayName: input.displayName,
    });
    return {
      escrowUserId: customer.customerId,
      escrowWalletId: customer.customerId,
      kycLevel: "none",
    };
  }

  async createKycOnboardingUrl(input: {
    escrowUserId: string;
    returnUrl: string;
  }): Promise<{ url: string; sessionId: string }> {
    const link = await createConnectOnboardingLink({
      accountId: input.escrowUserId,
      refreshUrl: input.returnUrl,
      returnUrl: input.returnUrl,
    });
    return { url: link.url, sessionId: `stripe_onboard_${input.escrowUserId}` };
  }

  async ensurePactPotWallet(input: {
    pactId: string;
    ownerEscrowUserId: string;
    title: string;
    currency: string;
  }): Promise<{ potWalletId: string }> {
    // Stripe holds platform balance in ledger; pact pot segregation is enforced by K-01 SQL invariants.
    return { potWalletId: `stripe_pot_${input.pactId}` };
  }

  async collectIntoPot(input: {
    fromEscrowUserId: string;
    toPotWalletId: string;
    principalCents: number;
    feeCents: number;
    currency: string;
    idempotencyKey: string;
    customerId?: string;
    paymentMethodId?: string;
    description?: string;
  }): Promise<{ payInId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const principal = assertPositiveIntCents(input.principalCents, "principalCents");
    const fee = assertNonNegativeIntCents(input.feeCents, "feeCents");

    if (!input.paymentMethodId) {
      return {
        payInId: "",
        status: "failed",
        errorMessage: "MISSING_PAYMENT_METHOD",
      };
    }

    const res = await chargeOffSessionPaymentIntent({
      customerId: input.customerId ?? input.fromEscrowUserId,
      paymentMethodId: input.paymentMethodId,
      amountCents: principal + fee,
      currency: input.currency,
      idempotencyKey: input.idempotencyKey,
      description: input.description ?? `LOCKDIN Escrow Collect (${input.toPotWalletId})`,
      metadata: {
        potWalletId: input.toPotWalletId,
        principalCents: String(principal),
        feeCents: String(fee),
      },
    });

    if (res.ok) {
      return { payInId: res.paymentIntentId, status: "settled" };
    }
    return {
      payInId: res.paymentIntentId ?? "",
      status: "failed",
      errorMessage: res.failureMessage,
    };
  }

  async payoutWinnerFromPot(input: {
    fromPotWalletId: string;
    toEscrowUserId: string;
    toEscrowWalletId: string;
    bankAccountId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{
    transferId: string;
    payoutId: string;
    status: EscrowTxStatus;
    errorMessage?: string;
  }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");
    const destinationAccountId = input.bankAccountId || input.toEscrowUserId;

    const readiness = await checkConnectPayoutsEnabled(destinationAccountId);
    if (!readiness.payoutsEnabled) {
      return {
        transferId: "",
        payoutId: "",
        status: "failed",
        errorMessage: "STRIPE_CONNECT_PAYOUTS_NOT_ENABLED",
      };
    }

    const transfer = await createStripeTransfer({
      destinationAccountId,
      amountCents: amount,
      currency: input.currency,
      idempotencyKey: input.idempotencyKey,
      metadata: {
        fromPotWalletId: input.fromPotWalletId,
        toEscrowWalletId: input.toEscrowWalletId,
      },
    });
    return {
      transferId: transfer.transferId,
      payoutId: transfer.transferId,
      status: "settled",
    };
  }

  async refundFromPot(input: {
    payInId: string;
    authorEscrowUserId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: EscrowTxStatus; errorMessage?: string }> {
    const amount = assertPositiveIntCents(input.amountCents, "amountCents");

    const res = await createStripeRefund({
      paymentIntentId: input.payInId,
      amountCents: amount,
      idempotencyKey: input.idempotencyKey,
      metadata: {
        authorEscrowUserId: input.authorEscrowUserId,
        ...(input.metadata ?? {}),
      },
    });
    const status: EscrowTxStatus =
      res.status === "succeeded"
        ? "settled"
        : res.status === "pending"
          ? "pending"
          : "failed";
    return { refundId: res.refundId, status };
  }

  verifyWebhookSignature(
    rawBody: string,
    headers: Headers
  ): { valid: boolean; reason?: string } {
    try {
      verifyStripeWebhookEvent(rawBody, headers.get("stripe-signature"));
      return { valid: true };
    } catch (err) {
      return {
        valid: false,
        reason: err instanceof Error ? err.message : "INVALID_STRIPE_SIGNATURE",
      };
    }
  }

  async resolveWebhookEvent(): Promise<{
    escrowUserId?: string;
    kycLevel?: EscrowKycLevel;
    payInId?: string;
    amountCents?: number;
  }> {
    // Stripe webhooks are verified and resolved directly via `/api/webhooks/stripe`.
    return {};
  }
}

/**
 * Deterministic dev/test Escrow adapter.
 * Strictly throws `MOCK_ESCROW_FORBIDDEN_IN_PROD` if invoked in hosted production.
 */
export class MockEscrowAdapter implements EscrowAdapter {
  readonly provider = "mock" as const;

  private assertAllowed(): void {
    const cfg = getConfig();
    if (cfg.isProduction && cfg.appMode === "hosted") {
      throw new Error("MOCK_ESCROW_FORBIDDEN_IN_PROD");
    }
  }

  private cleanKey(raw: string): string {
    return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
  }

  async ensureUserAndWallet(input: {
    userId: string;
    email: string;
    displayName: string;
    currency: string;
  }): Promise<{ escrowUserId: string; escrowWalletId: string; kycLevel: EscrowKycLevel }> {
    this.assertAllowed();
    const id = this.cleanKey(input.userId);
    return {
      escrowUserId: `mock_eu_${id}`,
      escrowWalletId: `mock_ew_${id}_${input.currency.toLowerCase()}`,
      kycLevel: "regular",
    };
  }

  async createKycOnboardingUrl(input: {
    escrowUserId: string;
    returnUrl: string;
  }): Promise<{ url: string; sessionId: string }> {
    this.assertAllowed();
    const sessionId = `mock_kyc_${this.cleanKey(input.escrowUserId)}`;
    const sep = input.returnUrl.includes("?") ? "&" : "?";
    return {
      url: `${input.returnUrl}${sep}mock_kyc=1&session=${encodeURIComponent(sessionId)}`,
      sessionId,
    };
  }

  async ensurePactPotWallet(input: {
    pactId: string;
    ownerEscrowUserId: string;
    title: string;
    currency: string;
  }): Promise<{ potWalletId: string }> {
    this.assertAllowed();
    return {
      potWalletId: `mock_pot_${this.cleanKey(input.pactId)}_${input.currency.toLowerCase()}`,
    };
  }

  async collectIntoPot(input: {
    fromEscrowUserId: string;
    toPotWalletId: string;
    principalCents: number;
    feeCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{ payInId: string; status: EscrowTxStatus; errorMessage?: string }> {
    this.assertAllowed();
    assertPositiveIntCents(input.principalCents, "principalCents");
    assertNonNegativeIntCents(input.feeCents, "feeCents");
    if (input.fromEscrowUserId.includes("fail")) {
      return {
        payInId: `mock_payin_fail_${this.cleanKey(input.idempotencyKey)}`,
        status: "failed",
        errorMessage: "MOCK_PAYIN_DECLINED",
      };
    }
    return {
      payInId: `mock_payin_${this.cleanKey(input.idempotencyKey)}`,
      status: "settled",
    };
  }

  async payoutWinnerFromPot(input: {
    fromPotWalletId: string;
    toEscrowUserId: string;
    toEscrowWalletId: string;
    bankAccountId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{
    transferId: string;
    payoutId: string;
    status: EscrowTxStatus;
    errorMessage?: string;
  }> {
    this.assertAllowed();
    assertPositiveIntCents(input.amountCents, "amountCents");
    const suffix = this.cleanKey(input.idempotencyKey);
    return {
      transferId: `mock_tr_${suffix}`,
      payoutId: `mock_po_${suffix}`,
      status: "settled",
    };
  }

  async refundFromPot(input: {
    payInId: string;
    authorEscrowUserId: string;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: EscrowTxStatus; errorMessage?: string }> {
    this.assertAllowed();
    assertPositiveIntCents(input.amountCents, "amountCents");
    return {
      refundId: `mock_ref_${this.cleanKey(input.idempotencyKey)}`,
      status: "settled",
    };
  }

  verifyWebhookSignature(
    rawBody: string,
    headers: Headers
  ): { valid: boolean; reason?: string } {
    const cfg = getConfig();
    if (cfg.isProduction) {
      return { valid: false, reason: "MOCK_WEBHOOK_SECRET_NOT_CONFIGURED" };
    }
    const secret = process.env.MOCK_ESCROW_WEBHOOK_SECRET?.trim() || null;
    if (!secret) {
      return { valid: false, reason: "MOCK_WEBHOOK_SECRET_NOT_CONFIGURED" };
    }
    const signature = headers.get("x-mock-escrow-signature");
    return verifyHmacHexHeader(rawBody, secret, signature);
  }

  async resolveWebhookEvent(input: {
    eventType: string;
    resourceId: string;
  }): Promise<{
    escrowUserId?: string;
    kycLevel?: EscrowKycLevel;
    payInId?: string;
    amountCents?: number;
  }> {
    this.assertAllowed();
    const upper = input.eventType.trim().toUpperCase();
    const id = input.resourceId.trim();
    if (!id) return {};
    if (upper === "KYC_SUCCEEDED" || upper === "KYC_REGULAR") {
      return { escrowUserId: id, kycLevel: "regular" };
    }
    if (upper === "KYC_FAILED" || upper === "KYC_REFUSED") {
      return { escrowUserId: id, kycLevel: "none" };
    }
    if (upper.includes("DISPUTE") || upper.includes("REFUND")) {
      return { payInId: id };
    }
    return {};
  }
}

export function getEscrowAdapter(providerOverride?: EscrowProviderId): EscrowAdapter {
  const cfg = getConfig();
  const provider = providerOverride ?? cfg.escrowProvider;

  if (cfg.isProduction && cfg.appMode === "hosted" && provider === "mock") {
    throw new Error("MOCK_ESCROW_FORBIDDEN_IN_PROD");
  }

  switch (provider) {
    case "mangopay":
      return new MangopayEscrowAdapter();
    case "lemonway":
      return new LemonwayEscrowAdapter();
    case "stripe":
      return new StripeEscrowAdapter();
    case "mock":
      return new MockEscrowAdapter();
  }
}
