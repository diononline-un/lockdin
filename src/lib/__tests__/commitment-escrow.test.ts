import { spawnSync } from "node:child_process";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Invoice, User } from "@/db/schema";
import {
  getConfig,
  isCommitmentCashbackEnabled,
  isSafeHttpsExternalUrl,
  validateProductionConfig,
} from "@/lib/config";
import { hmacSha256Hex, normalizeEmailForDedup } from "@/lib/crypto";
import {
  COMMITMENT_PASS_BLOCKS_TOTAL,
  COMMITMENT_PASS_TIERS,
  allocateBlockCashbackShares,
  buildLockedCommitmentPactRules,
  computeCommitmentReserveSummary,
  computeCommitmentTierPricing,
  evaluateCommitmentBlock,
} from "@/lib/engine/commitment-pass";
import { computeAdditiveEscrowClawback } from "@/lib/engine/lim-billing";
import {
  LemonwayEscrowAdapter,
  MangopayEscrowAdapter,
  MockEscrowAdapter,
  getEscrowAdapter,
} from "@/lib/payments/escrow";
import { recordReferralCommissionForInvoice } from "@/lib/referrals";

const STRONG_ENC_KEY = "K9x!mP2vQ7rT4wZ8nB6cF1hJ5kL3sD0a";
const STRONG_CRON_SECRET = "CronSec_9f3A7b2E1d4C8h6K";
const STRONG_WH_SECRET = "WhSec_9f3A7b2E1d4C8h6K";

const SAVED_NODE_ENV = process.env.NODE_ENV;
const SAVED_APP_MODE = process.env.APP_MODE;
const SAVED_MP_SECRET = process.env.MANGOPAY_WEBHOOK_SECRET;
const SAVED_MP_CLIENT = process.env.MANGOPAY_CLIENT_ID;
const SAVED_MP_KEY = process.env.MANGOPAY_API_KEY;
const SAVED_MP_FEES = process.env.MANGOPAY_FEES_WALLET_ID;
const SAVED_LW_URL = process.env.LEMONWAY_API_URL;
const SAVED_LW_KEY = process.env.LEMONWAY_API_KEY;
const SAVED_LW_ACC = process.env.LEMONWAY_ACCOUNT_ID;
const SAVED_LW_SECRET = process.env.LEMONWAY_WEBHOOK_SECRET;
const SAVED_MOCK_WH_SECRET = process.env.MOCK_ESCROW_WEBHOOK_SECRET;
const SAVED_ESCROW = process.env.ESCROW_PROVIDER;

function setEnv(key: string, value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setEnv("NODE_ENV", SAVED_NODE_ENV);
  setEnv("APP_MODE", SAVED_APP_MODE);
  setEnv("MANGOPAY_WEBHOOK_SECRET", SAVED_MP_SECRET);
  setEnv("MANGOPAY_CLIENT_ID", SAVED_MP_CLIENT);
  setEnv("MANGOPAY_API_KEY", SAVED_MP_KEY);
  setEnv("MANGOPAY_FEES_WALLET_ID", SAVED_MP_FEES);
  setEnv("LEMONWAY_API_URL", SAVED_LW_URL);
  setEnv("LEMONWAY_API_KEY", SAVED_LW_KEY);
  setEnv("LEMONWAY_ACCOUNT_ID", SAVED_LW_ACC);
  setEnv("LEMONWAY_WEBHOOK_SECRET", SAVED_LW_SECRET);
  setEnv("MOCK_ESCROW_WEBHOOK_SECRET", SAVED_MOCK_WH_SECRET);
  setEnv("ESCROW_PROVIDER", SAVED_ESCROW);
});

function makeHostedEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    APP_MODE: "hosted",
    APP_URL: "https://lockdin.example",
    DATABASE_URL: "postgres://lockdin:strongpass@db.internal:5432/lockdin",
    ENCRYPTION_KEY: STRONG_ENC_KEY,
    CRON_SECRET: STRONG_CRON_SECRET,
    MOCK_STRIPE: "false",
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: "re_live_123456",
    SMS_PROVIDER: "twilio",
    TWILIO_ACCOUNT_SID: "AC1234567890",
    TWILIO_AUTH_TOKEN: "twilio_auth_secret",
    TWILIO_FROM_NUMBER: "+491701234567",
    MOR_PROVIDER: "paddle",
    PADDLE_API_KEY: "pdl_live_secret_123",
    PADDLE_WEBHOOK_SECRET: "pdl_whsec_123",
    PADDLE_SOLO_PRICE_ID: "pri_solo_123",
    PADDLE_GROUP_PRICE_ID: "pri_group_123",
    LEGAL_COMPANY_NAME: "LOCKDIN GmbH",
    LEGAL_ADDRESS: "Musterstraße 1, 10115 Berlin",
    LEGAL_EMAIL: "legal@lockdin.example",
    ...overrides,
  };
}

function createFakeReferralDb() {
  const insertedValues: Array<Record<string, unknown>> = [];
  const referrer = {
    id: "ref-1",
    email: "referrer@example.com",
    normalizedEmail: "referrer@example.com",
    stripeCardFingerprint: "fp_ref",
    deletedAt: null,
  };
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [referrer],
        }),
      }),
    }),
    insert: () => ({
      values: (val: Record<string, unknown>) => {
        insertedValues.push(val);
        return {
          onConflictDoNothing: () => ({
            returning: async () => [{ id: "comm-new" }],
          }),
        };
      },
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => [],
        }),
      }),
    }),
  };
  return {
    tx: tx as unknown as Parameters<typeof recordReferralCommissionForInvoice>[0],
    insertedValues,
  };
}

describe("Commitment Cashback Pass engine", () => {
  it("defines IRON/TITANIUM/OBSIDIAN tiers, server-clamped fee, and zero-drift block shares", () => {
    expect(COMMITMENT_PASS_TIERS.iron.grossAmountCents).toBe(10000);
    expect(COMMITMENT_PASS_TIERS.titanium.grossAmountCents).toBe(20000);
    expect(COMMITMENT_PASS_TIERS.obsidian.grossAmountCents).toBe(30000);

    expect(COMMITMENT_PASS_BLOCKS_TOTAL).toBe(13);
    expect(computeCommitmentTierPricing("iron", 1900)).toEqual({
      tier: "iron",
      grossAmountCents: 10000,
      serviceFeeCents: 1900,
      maxCashbackCents: 8100,
      perBlockCashbackCents: 623,
    });
    // Clamps client/invalid values to 1000..3900
    expect(computeCommitmentTierPricing("iron", 50).serviceFeeCents).toBe(1000);
    expect(computeCommitmentTierPricing("obsidian", 9999).serviceFeeCents).toBe(3900);

    for (const tier of ["iron", "titanium", "obsidian"] as const) {
      const pricing = computeCommitmentTierPricing(tier, 1900);
      const shares = allocateBlockCashbackShares(pricing.maxCashbackCents, 13);
      expect(shares).toHaveLength(13);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(pricing.maxCashbackCents);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }
  });

  it("locks immutable solo-proof rules with no manual check-ins, freezes, or drop-off fee", () => {
    const rules = buildLockedCommitmentPactRules();
    expect(rules.durationWeeks).toBe(52);
    expect(rules.workoutsPerWeek).toBe(3);
    expect(rules.allowedSources).toEqual(["photo", "hevy", "strava", "ios_shortcut"]);
    expect(rules.allowedSources).not.toContain("manual");
    expect(rules.requirePhotoWithApiSync).toBe(true);
    expect(rules.minDurationMinutes).toBe(25);
    expect(rules.annualFreezeAllowance).toBe(0);
    expect(rules.makeUpWindowWeeks).toBe(0);
    expect(rules.sickDaysPerYear).toBe(0);
    expect(rules.allowHalfCreditWorkouts).toBe(false);
    expect(rules.dropOffFeeCents).toBe(0);
  });

  it("evaluates 4-week blocks strictly on finalized zero-miss weeks with >=6 units", () => {
    const threeWeeks = [0, 1, 2].map((w) => ({
      weekIndex: w,
      completedUnits: 6,
      missedUnits: 0,
    }));
    expect(
      evaluateCommitmentBlock({
        blockIndex: 0,
        weekEvaluations: threeWeeks,
        maxCashbackCents: 18100,
      })
    ).toEqual({
      ready: false,
      passed: false,
      cashbackDeltaCents: 0,
      forfeitedDeltaCents: 0,
    });

    const passedFour = [
      ...threeWeeks,
      { weekIndex: 3, completedUnits: 6, missedUnits: 0 },
    ];
    expect(
      evaluateCommitmentBlock({
        blockIndex: 0,
        weekEvaluations: passedFour,
        maxCashbackCents: 18100,
      })
    ).toEqual({
      ready: true,
      passed: true,
      cashbackDeltaCents: 1393,
      forfeitedDeltaCents: 0,
    });

    const missedOne = [
      ...threeWeeks,
      { weekIndex: 3, completedUnits: 4, missedUnits: 2 },
    ];
    expect(
      evaluateCommitmentBlock({
        blockIndex: 0,
        weekEvaluations: missedOne,
        maxCashbackCents: 18100,
      })
    ).toEqual({
      ready: true,
      passed: false,
      cashbackDeltaCents: 0,
      forfeitedDeltaCents: 1393,
    });

    // Block 12 (weeks 48..51) evaluates the final 4 weeks of the 52-week year.
    const finalFour = [48, 49, 50, 51].map((w) => ({
      weekIndex: w,
      completedUnits: 6,
      missedUnits: 0,
    }));
    expect(
      evaluateCommitmentBlock({
        blockIndex: 12,
        weekEvaluations: finalFour,
        maxCashbackCents: 18100,
      })
    ).toEqual({
      ready: true,
      passed: true,
      cashbackDeltaCents: 1392,
      forfeitedDeltaCents: 0,
    });
  });

  it("balances operator reserves cleanly so customer cashback liabilities stay segregated", () => {
    const summary = computeCommitmentReserveSummary([
      {
        status: "pending_payment",
        grossAmountCents: 10000,
        serviceFeeCents: 1900,
        maxCashbackCents: 8100,
        earnedCashbackCents: 0,
        forfeitedCents: 0,
        refundedCashbackCents: 0,
      },
      {
        status: "active",
        grossAmountCents: 10000,
        serviceFeeCents: 1900,
        maxCashbackCents: 8100,
        earnedCashbackCents: 624,
        forfeitedCents: 623,
        refundedCashbackCents: 0,
      },
      {
        status: "settled",
        grossAmountCents: 20000,
        serviceFeeCents: 1900,
        maxCashbackCents: 18100,
        earnedCashbackCents: 15316,
        forfeitedCents: 2784,
        refundedCashbackCents: 15316,
      },
    ]);

    expect(summary).toEqual({
      totalGrossCollectedCents: 30000,
      recognizedServiceRevenueCents: 3800,
      forfeitedRevenueCents: 3407,
      reservedCashbackLiabilityCents: 7477,
      alreadyRefundedCents: 15316,
    });
    expect(
      summary.recognizedServiceRevenueCents +
        summary.forfeitedRevenueCents +
        summary.reservedCashbackLiabilityCents +
        summary.alreadyRefundedCents
    ).toBe(summary.totalGrossCollectedCents);
  });
});

describe("Commitment Pass referral commission cap", () => {
  it("caps commission strictly to net fixed serviceFeeCents and NEVER draws from cashback principal", async () => {
    const fakeDb = createFakeReferralDb();
    const referred: Pick<
      User,
      "id" | "email" | "normalizedEmail" | "referredByUserId" | "stripeCardFingerprint"
    > = {
      id: "user-2",
      email: "friend@example.com",
      normalizedEmail: normalizeEmailForDedup("friend@example.com"),
      referredByUserId: "ref-1",
      stripeCardFingerprint: "fp_friend",
    };

    const invoice: Pick<
      Invoice,
      | "id"
      | "kind"
      | "status"
      | "grossAmountCents"
      | "vatAmountCents"
      | "morFeeCents"
      | "netAmountCents"
      | "createdAt"
    > = {
      id: "inv-obsidian",
      kind: "commitment_pass_obsidian",
      status: "paid",
      grossAmountCents: 30000,
      vatAmountCents: 303,
      morFeeCents: 250,
      netAmountCents: 29447,
      createdAt: new Date("2026-12-26T00:00:00Z"),
    };

    // Even if a buggy caller passes commissionableNetCents = 29447, commission MUST cap to €19 fee net!
    const res = await recordReferralCommissionForInvoice(fakeDb.tx, invoice, referred, {
      commissionableNetCents: 29447,
      serviceFeeCents: 1900,
    });
    // feeGross 1900 - 19% VAT (303) - morFee (250) = 1347; 50% = 673
    expect(res).toEqual({ created: true, commissionCents: 673 });
    expect(fakeDb.insertedValues[0]).toMatchObject({
      netBasisCents: 1347,
      commissionCents: 673,
    });
  });
});

describe("EU Escrow config fail-fast & provider adapters", () => {
  it("defaults ENABLE_COMMITMENT_CASHBACK_PASS=false and clamps COMMITMENT_PASS_SERVICE_FEE_CENTS", () => {
    expect(isCommitmentCashbackEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(
      getConfig({ NODE_ENV: "test", COMMITMENT_PASS_SERVICE_FEE_CENTS: "500" })
        .commitmentPassServiceFeeCents
    ).toBe(1000);
    expect(
      getConfig({ NODE_ENV: "test", COMMITMENT_PASS_SERVICE_FEE_CENTS: "5000" })
        .commitmentPassServiceFeeCents
    ).toBe(3900);
  });

  it("whitelists ESCROW_PROVIDER in config.ts and entrypoint.sh when ENABLE_LIM_P2P_POTS=true in hosted prod", () => {
    expect(
      validateProductionConfig(makeHostedEnv({ ENABLE_LIM_P2P_POTS: "true", ESCROW_PROVIDER: "mock" })).ok
    ).toBe(false);
    expect(
      validateProductionConfig(makeHostedEnv({ ENABLE_LIM_P2P_POTS: "true", ESCROW_PROVIDER: "unknown" })).ok
    ).toBe(false);
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "mangopay",
          MANGOPAY_CLIENT_ID: "cid",
          MANGOPAY_API_KEY: "key",
          MANGOPAY_WEBHOOK_SECRET: "weak",
          MANGOPAY_FEES_WALLET_ID: "w_fees",
        })
      ).errors.join(" ")
    ).toContain("MANGOPAY_WEBHOOK_SECRET");
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "mangopay",
          MANGOPAY_CLIENT_ID: "cid",
          MANGOPAY_API_KEY: "key",
          MANGOPAY_WEBHOOK_SECRET: STRONG_WH_SECRET,
          MANGOPAY_FEES_WALLET_ID: "",
        })
      ).errors.join(" ")
    ).toContain("MANGOPAY_FEES_WALLET_ID");
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "mangopay",
          MANGOPAY_CLIENT_ID: "cid",
          MANGOPAY_API_KEY: "key",
          MANGOPAY_WEBHOOK_SECRET: STRONG_WH_SECRET,
          MANGOPAY_FEES_WALLET_ID: "w_fees",
        })
      ).ok
    ).toBe(true);
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "lemonway",
          LEMONWAY_API_URL: "http://127.0.0.1:8080",
          LEMONWAY_API_KEY: "lw_key",
          LEMONWAY_ACCOUNT_ID: "lw_acc",
          LEMONWAY_WEBHOOK_SECRET: STRONG_WH_SECRET,
        })
      ).errors.join(" ")
    ).toContain("LEMONWAY_API_URL");
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "lemonway",
          LEMONWAY_API_URL: "https://sandbox-api.lemonway.fr",
          LEMONWAY_API_KEY: "lw_key",
          LEMONWAY_ACCOUNT_ID: "lw_acc",
          LEMONWAY_WEBHOOK_SECRET: "aaaaaaaaaaaaaaab",
        })
      ).errors.join(" ")
    ).toContain("LEMONWAY_WEBHOOK_SECRET");
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "lemonway",
          LEMONWAY_API_URL: "HTTPS://sandbox-api.lemonway.fr",
          LEMONWAY_API_KEY: "lw_key",
          LEMONWAY_ACCOUNT_ID: "lw_acc",
          LEMONWAY_WEBHOOK_SECRET: STRONG_WH_SECRET,
        })
      ).ok
    ).toBe(true);

    const scriptPath = path.resolve(process.cwd(), "scripts/entrypoint.sh");
    const shRes = spawnSync("sh", [scriptPath], {
      env: {
        PATH: process.env.PATH,
        ...makeHostedEnv({ ENABLE_LIM_P2P_POTS: "true", ESCROW_PROVIDER: "mock" }),
      },
      encoding: "utf8",
    });
    expect(shRes.status).toBe(1);
    expect(shRes.stderr).toContain("ESCROW_PROVIDER");

    const shWeakMp = spawnSync("sh", [scriptPath], {
      env: {
        PATH: process.env.PATH,
        ...makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "mangopay",
          MANGOPAY_CLIENT_ID: "cid",
          MANGOPAY_API_KEY: "key",
          MANGOPAY_WEBHOOK_SECRET: "short",
          MANGOPAY_FEES_WALLET_ID: "w_fees",
        }),
      },
      encoding: "utf8",
    });
    expect(shWeakMp.status).toBe(1);
    expect(shWeakMp.stderr).toContain("MANGOPAY_WEBHOOK_SECRET");

    const shWeakLw = spawnSync("sh", [scriptPath], {
      env: {
        PATH: process.env.PATH,
        ...makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "lemonway",
          LEMONWAY_API_URL: "https://sandbox-api.lemonway.fr",
          LEMONWAY_API_KEY: "lw_key",
          LEMONWAY_ACCOUNT_ID: "lw_acc",
          LEMONWAY_WEBHOOK_SECRET: "1111111111111111",
        }),
      },
      encoding: "utf8",
    });
    expect(shWeakLw.status).toBe(1);
    expect(shWeakLw.stderr).toContain("LEMONWAY_WEBHOOK_SECRET");
  });

  it("blocks MockEscrowAdapter in hosted production, fails closed on missing/prod mock webhook secret, and verifies Mangopay/Lemonway HMAC signatures", async () => {
    setEnv("NODE_ENV", "production");
    setEnv("APP_MODE", "hosted");
    setEnv("ESCROW_PROVIDER", "mock");

    expect(() => getEscrowAdapter()).toThrow("MOCK_ESCROW_FORBIDDEN_IN_PROD");
    const mock = new MockEscrowAdapter();
    await expect(
      mock.ensureUserAndWallet({
        userId: "u1",
        email: "a@b.de",
        displayName: "Alice",
        currency: "EUR",
      })
    ).rejects.toThrow("MOCK_ESCROW_FORBIDDEN_IN_PROD");

    const body = JSON.stringify({ EventType: "PAYIN_NORMAL_SUCCEEDED", ResourceId: "123" });
    setEnv("MOCK_ESCROW_WEBHOOK_SECRET", STRONG_WH_SECRET);
    const mockSig = hmacSha256Hex(STRONG_WH_SECRET, body);
    // HOCH-03: Must fail closed in NODE_ENV=production even when MOCK_ESCROW_WEBHOOK_SECRET is set.
    expect(
      mock.verifyWebhookSignature(body, new Headers({ "x-mock-escrow-signature": mockSig }))
    ).toEqual({ valid: false, reason: "MOCK_WEBHOOK_SECRET_NOT_CONFIGURED" });

    // In non-production, missing secret fails closed; explicit secret verifies HMAC.
    setEnv("NODE_ENV", "test");
    setEnv("APP_MODE", "selfhosted");
    setEnv("MOCK_ESCROW_WEBHOOK_SECRET", undefined);
    expect(
      mock.verifyWebhookSignature(body, new Headers({ "x-mock-escrow-signature": mockSig }))
    ).toEqual({ valid: false, reason: "MOCK_WEBHOOK_SECRET_NOT_CONFIGURED" });
    setEnv("MOCK_ESCROW_WEBHOOK_SECRET", STRONG_WH_SECRET);
    expect(
      mock.verifyWebhookSignature(body, new Headers({ "x-mock-escrow-signature": mockSig }))
    ).toEqual({ valid: true });

    setEnv("MANGOPAY_WEBHOOK_SECRET", STRONG_WH_SECRET);
    const mpSig = hmacSha256Hex(STRONG_WH_SECRET, body);
    const mp = new MangopayEscrowAdapter();
    expect(
      mp.verifyWebhookSignature(body, new Headers({ "x-mangopay-signature": mpSig }))
    ).toEqual({ valid: true });
    expect(
      mp.verifyWebhookSignature(body, new Headers({ "x-mangopay-signature": "0".repeat(64) })).valid
    ).toBe(false);

    setEnv("LEMONWAY_WEBHOOK_SECRET", STRONG_WH_SECRET);
    const lwSig = hmacSha256Hex(STRONG_WH_SECRET, body);
    const lw = new LemonwayEscrowAdapter();
    expect(
      lw.verifyWebhookSignature(body, new Headers({ "x-lemonway-signature": `sha256=${lwSig}` }))
    ).toEqual({ valid: true });
    expect(lw.verifyWebhookSignature(body, new Headers()).valid).toBe(false);
  });

  it("enforces Lemonway live KYC check before /v2/p2p (HOCH-02), resolves authoritative webhook resources (HOCH-04), and blocks SSRF/path traversal (MITTEL-02)", async () => {
    // SSRF & URL checks
    expect(isSafeHttpsExternalUrl("HTTPS://sandbox-api.lemonway.fr/rest")).toBe(true);
    expect(isSafeHttpsExternalUrl("http://sandbox-api.lemonway.fr")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://localhost/api")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://127.0.0.1/api")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://169.254.169.254/latest")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://10.0.0.1/api")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://192.168.1.10/api")).toBe(false);
    expect(isSafeHttpsExternalUrl("https://[::1]/api")).toBe(false);

    setEnv("NODE_ENV", "test");
    setEnv("LEMONWAY_API_URL", "https://sandbox-api.lemonway.fr");
    setEnv("LEMONWAY_API_KEY", "lw_api_key");
    setEnv("LEMONWAY_ACCOUNT_ID", "lw_parent");
    setEnv("MANGOPAY_CLIENT_ID", "mp_client");
    setEnv("MANGOPAY_API_KEY", "mp_key");
    setEnv("MANGOPAY_FEES_WALLET_ID", "mp_fees");

    const calls: Array<{ url: string; method: string; redirect?: string }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      calls.push({ url: urlStr, method: init?.method ?? "GET", redirect: init?.redirect });

      if (urlStr.includes("/v2/accounts/unverified_u1")) {
        return new Response(JSON.stringify({ account: { id: "unverified_u1", kycStatus: 5 } }), {
          status: 200,
        });
      }
      if (urlStr.includes("/v2/accounts/verified_u1")) {
        return new Response(JSON.stringify({ account: { id: "verified_u1", kycStatus: 6 } }), {
          status: 200,
        });
      }
      if (urlStr.endsWith("/v2/p2p")) {
        return new Response(JSON.stringify({ transaction: { id: "p2p_1", status: 3 } }), {
          status: 200,
        });
      }
      if (urlStr.endsWith("/v2/moneyouts/bankwire")) {
        return new Response(JSON.stringify({ transaction: { id: "mo_1", status: 3 } }), {
          status: 200,
        });
      }
      if (urlStr.includes("/kyc/documents/doc_123")) {
        return new Response(JSON.stringify({ UserId: "mp_u1", Status: "VALIDATED" }), {
          status: 200,
        });
      }
      if (urlStr.includes("/refunds/ref_123")) {
        return new Response(
          JSON.stringify({ InitialTransactionId: "payin_1", DebitedFunds: { Amount: 5000 } }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/disputes/disp_123")) {
        return new Response(
          JSON.stringify({ InitialTransactionId: "payin_2", DisputedFunds: { Amount: 3000 } }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/v2/transactions/tx_99")) {
        return new Response(
          JSON.stringify({ transaction: { id: "tx_99", initialTransactionId: "lw_pi_99", totalAmount: 2500 } }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const lw = new LemonwayEscrowAdapter();
    const blocked = await lw.payoutWinnerFromPot({
      fromPotWalletId: "pot_1",
      toEscrowUserId: "unverified_u1",
      toEscrowWalletId: "unverified_u1",
      bankAccountId: "iban_1",
      amountCents: 2000,
      currency: "EUR",
      idempotencyKey: "payout_1",
    });
    expect(blocked).toEqual({
      transferId: "",
      payoutId: "",
      status: "failed",
      errorMessage: "LEMONWAY_KYC_REGULAR_REQUIRED",
    });
    expect(calls.some((c) => c.url.endsWith("/v2/p2p"))).toBe(false);

    const allowed = await lw.payoutWinnerFromPot({
      fromPotWalletId: "pot_1",
      toEscrowUserId: "verified_u1",
      toEscrowWalletId: "verified_u1",
      bankAccountId: "iban_1",
      amountCents: 2000,
      currency: "EUR",
      idempotencyKey: "payout_2",
    });
    expect(allowed).toEqual({
      transferId: "p2p_1",
      payoutId: "mo_1",
      status: "settled",
    });
    expect(calls.every((c) => c.redirect === "error")).toBe(true);

    // Path traversal blocked
    await expect(
      lw.resolveWebhookEvent({ eventType: "KYC_SUCCEEDED", resourceId: "../admin" })
    ).rejects.toThrow("INVALID_PROVIDER_ID");

    // Authoritative Lemonway resolution
    expect(
      await lw.resolveWebhookEvent({ eventType: "KYC_SUCCEEDED", resourceId: "verified_u1" })
    ).toEqual({ escrowUserId: "verified_u1", kycLevel: "regular" });
    expect(
      await lw.resolveWebhookEvent({ eventType: "DISPUTE_CREATED", resourceId: "tx_99" })
    ).toEqual({ payInId: "lw_pi_99", amountCents: 2500 });

    // Authoritative Mangopay resolution
    const mp = new MangopayEscrowAdapter();
    expect(
      await mp.resolveWebhookEvent({ eventType: "KYC_SUCCEEDED", resourceId: "doc_123" })
    ).toEqual({ escrowUserId: "mp_u1", kycLevel: "regular" });
    expect(
      await mp.resolveWebhookEvent({ eventType: "PAYIN_REFUND_SUCCEEDED", resourceId: "ref_123" })
    ).toEqual({ payInId: "payin_1", amountCents: 5000 });
    expect(
      await mp.resolveWebhookEvent({ eventType: "DISPUTE_CREATED", resourceId: "disp_123" })
    ).toEqual({ payInId: "payin_2", amountCents: 3000 });
  });

  it("accumulates sequential per-event partial refunds accurately without phantom realized pot [HOCH-04]", () => {
    // Charge: 10000c principal + 1000c fee = 11000c total
    // Refund #1: 5000c -> absorbs 1000c fee first, deducts 4000c principal
    const r1 = computeAdditiveEscrowClawback({
      chargePrincipalCents: 10000,
      chargeFeeCents: 1000,
      alreadyClawedBackPrincipalCents: 0,
      alreadyRefundedFeeCents: 0,
      eventAmountCents: 5000,
      isDispute: false,
    });
    expect(r1).toEqual({
      deltaPrincipalCents: 4000,
      deltaFeeCents: 1000,
      newTotalPrincipalClawedBackCents: 4000,
      isFullyRefunded: false,
    });

    // Refund #2: 6000c -> fee already absorbed, deducts remaining 6000c principal -> 100% refunded
    const r2 = computeAdditiveEscrowClawback({
      chargePrincipalCents: 10000,
      chargeFeeCents: 1000,
      alreadyClawedBackPrincipalCents: r1.newTotalPrincipalClawedBackCents,
      alreadyRefundedFeeCents: r1.deltaFeeCents,
      eventAmountCents: 6000,
      isDispute: false,
    });
    expect(r2).toEqual({
      deltaPrincipalCents: 6000,
      deltaFeeCents: 0,
      newTotalPrincipalClawedBackCents: 10000,
      isFullyRefunded: true,
    });

    // Fee-only refund (1000c) followed by principal refund (10000c)
    const feeOnly = computeAdditiveEscrowClawback({
      chargePrincipalCents: 10000,
      chargeFeeCents: 1000,
      alreadyClawedBackPrincipalCents: 0,
      alreadyRefundedFeeCents: 0,
      eventAmountCents: 1000,
      isDispute: false,
    });
    expect(feeOnly).toEqual({
      deltaPrincipalCents: 0,
      deltaFeeCents: 1000,
      newTotalPrincipalClawedBackCents: 0,
      isFullyRefunded: false,
    });

    const principalAfterFee = computeAdditiveEscrowClawback({
      chargePrincipalCents: 10000,
      chargeFeeCents: 1000,
      alreadyClawedBackPrincipalCents: feeOnly.newTotalPrincipalClawedBackCents,
      alreadyRefundedFeeCents: feeOnly.deltaFeeCents,
      eventAmountCents: 10000,
      isDispute: false,
    });
    expect(principalAfterFee).toEqual({
      deltaPrincipalCents: 10000,
      deltaFeeCents: 0,
      newTotalPrincipalClawedBackCents: 10000,
      isFullyRefunded: true,
    });

    // Dispute deducts directly against remaining principal (never absorbs fee first)
    const disp = computeAdditiveEscrowClawback({
      chargePrincipalCents: 10000,
      chargeFeeCents: 1000,
      alreadyClawedBackPrincipalCents: 0,
      alreadyRefundedFeeCents: 0,
      eventAmountCents: 5000,
      isDispute: true,
    });
    expect(disp).toEqual({
      deltaPrincipalCents: 5000,
      deltaFeeCents: 0,
      newTotalPrincipalClawedBackCents: 5000,
      isFullyRefunded: false,
    });
  });
});

