import { describe, expect, it } from "vitest";
import type { Invoice, ReferralCommission, User } from "@/db/schema";
import { hmacSha256Hex, normalizeEmailForDedup } from "@/lib/crypto";
import { computeTrueMorAmounts, verifyPaddleSignature } from "@/lib/payments/mor";
import {
  checkAntiSelfReferral,
  clawbackReferralCommissionForInvoice,
  recordReferralCommissionForInvoice,
} from "@/lib/referrals";

const SECRET = "pdl_ntfset_test_secret_1234567890";

function signPaddle(rawBody: string, tsSec: number, secret = SECRET): string {
  const h1 = hmacSha256Hex(secret, `${tsSec}:${rawBody}`);
  return `ts=${tsSec};h1=${h1}`;
}

function makeUser(overrides: Partial<User> = {}): Pick<User, "id" | "email" | "normalizedEmail" | "referredByUserId" | "stripeCardFingerprint"> {
  const email = overrides.email ?? "alice@gmail.com";
  return {
    id: overrides.id ?? "u-alice",
    email,
    normalizedEmail: overrides.normalizedEmail ?? normalizeEmailForDedup(email),
    referredByUserId: overrides.referredByUserId ?? null,
    stripeCardFingerprint: overrides.stripeCardFingerprint ?? null,
  };
}

function makeInvoice(
  overrides: Partial<Pick<Invoice, "id" | "kind" | "status" | "grossAmountCents" | "vatAmountCents" | "morFeeCents" | "createdAt">> = {}
) {
  return {
    id: overrides.id ?? "inv-1",
    kind: overrides.kind ?? "season_pass_solo",
    status: overrides.status ?? "paid",
    grossAmountCents: overrides.grossAmountCents ?? 1900,
    vatAmountCents: overrides.vatAmountCents ?? 303,
    morFeeCents: overrides.morFeeCents ?? 145,
    createdAt: overrides.createdAt ?? new Date("2026-12-01T12:00:00Z"),
  };
}

function createFakeReferralDb(params: {
  referrer?: { id: string; email: string; normalizedEmail: string; stripeCardFingerprint: string | null; deletedAt: Date | null } | null;
  existingCommission?: Pick<ReferralCommission, "id" | "invoiceId" | "status" | "commissionCents"> | null;
}) {
  const insertedValues: Array<Record<string, unknown>> = [];
  const updatedValues: Array<Record<string, unknown>> = [];

  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            if (params.existingCommission !== undefined) {
              return params.existingCommission ? [params.existingCommission] : [];
            }
            return params.referrer ? [params.referrer] : [];
          },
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
      set: (val: Record<string, unknown>) => {
        updatedValues.push(val);
        return {
          where: () => ({
            returning: async () => [{ id: params.existingCommission?.id ?? "comm-1" }],
          }),
        };
      },
    }),
  };

  return {
    tx: tx as unknown as Parameters<typeof recordReferralCommissionForInvoice>[0],
    insertedValues,
    updatedValues,
  };
}

describe("Paddle webhook HMAC & replay protection [K-08]", () => {
  const rawBody = JSON.stringify({ event_type: "transaction.completed", data: { id: "txn_123" } });
  const nowMs = Date.parse("2026-12-26T06:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);

  it("accepts a valid signature inside the ±5 minute window", () => {
    expect(verifyPaddleSignature(rawBody, signPaddle(rawBody, nowSec), SECRET, nowMs)).toBe(true);
    expect(verifyPaddleSignature(rawBody, signPaddle(rawBody, nowSec - 300), SECRET, nowMs)).toBe(true);
    expect(verifyPaddleSignature(rawBody, signPaddle(rawBody, nowSec + 300), SECRET, nowMs)).toBe(true);
  });

  it("blocks tampered bodies, wrong secrets, and malformed headers", () => {
    const validHeader = signPaddle(rawBody, nowSec);
    expect(verifyPaddleSignature(`${rawBody} `, validHeader, SECRET, nowMs)).toBe(false);
    expect(verifyPaddleSignature(rawBody, validHeader, "wrong-secret", nowMs)).toBe(false);
    expect(verifyPaddleSignature(rawBody, null, SECRET, nowMs)).toBe(false);
    expect(verifyPaddleSignature(rawBody, "ts=abc;h1=deadbeef", SECRET, nowMs)).toBe(false);
    expect(verifyPaddleSignature(rawBody, `ts=${nowSec}`, SECRET, nowMs)).toBe(false);
  });

  it("blocks replayed (>5 min old) and future-dated (>5 min ahead) signatures", () => {
    expect(verifyPaddleSignature(rawBody, signPaddle(rawBody, nowSec - 301), SECRET, nowMs)).toBe(false);
    expect(verifyPaddleSignature(rawBody, signPaddle(rawBody, nowSec + 301), SECRET, nowMs)).toBe(false);
  });

  it("supports multiple h1 signatures for secret rotation", () => {
    const oldSig = hmacSha256Hex("old_secret", `${nowSec}:${rawBody}`);
    const newSig = hmacSha256Hex(SECRET, `${nowSec}:${rawBody}`);
    const header = `ts=${nowSec};h1=${oldSig};h1=${newSig}`;
    expect(verifyPaddleSignature(rawBody, header, SECRET, nowMs)).toBe(true);
  });
});

describe("True MoR VAT & fee calculation", () => {
  it("deducts explicit VAT and MoR fee accurately", () => {
    expect(
      computeTrueMorAmounts({
        grossAmountCents: 1900,
        vatAmountCents: 303,
        morFeeCents: 145,
      })
    ).toEqual({
      grossAmountCents: 1900,
      vatAmountCents: 303,
      morFeeCents: 145,
      netAmountCents: 1452,
    });
  });

  it("derives VAT from subtotal when explicit vatAmountCents is absent", () => {
    expect(
      computeTrueMorAmounts({
        grossAmountCents: 3900,
        subtotalCents: 3277,
        morFeeCents: 245,
      })
    ).toEqual({
      grossAmountCents: 3900,
      vatAmountCents: 623,
      morFeeCents: 245,
      netAmountCents: 3032,
    });
  });

  it("falls back to 19% VAT extraction when both vat and subtotal are omitted", () => {
    const res = computeTrueMorAmounts({ grossAmountCents: 11900, morFeeCents: 500 });
    expect(res.vatAmountCents).toBe(1900);
    expect(res.netAmountCents).toBe(9500);
  });
});

describe("Anti-self-referral & 50% true-net commission rules [K-08 / M-05]", () => {
  it("normalizes Gmail aliases, dots, and googlemail.com domains", () => {
    expect(normalizeEmailForDedup("Alice+promo@gmail.com")).toBe("alice@gmail.com");
    expect(normalizeEmailForDedup("a.lice@googlemail.com")).toBe("alice@gmail.com");
    expect(normalizeEmailForDedup("a.lice+tag@example.com")).toBe("a.lice@example.com");
  });

  it("blocks same userId, Gmail alias/dot match, card fingerprint match, and IP hash match", () => {
    const referrer = makeUser({ id: "u1", email: "alice+promo@gmail.com", stripeCardFingerprint: "fp_123" });

    expect(
      checkAntiSelfReferral({
        referrerUser: referrer,
        referredUser: makeUser({ id: "u1", email: "other@example.com" }),
      })
    ).toEqual({ allowed: false, reason: "SELF_REFERRAL_USER_ID" });

    expect(
      checkAntiSelfReferral({
        referrerUser: referrer,
        referredUser: makeUser({ id: "u2", email: "a.lice@googlemail.com" }),
      })
    ).toEqual({ allowed: false, reason: "SELF_REFERRAL_EMAIL" });

    expect(
      checkAntiSelfReferral({
        referrerUser: referrer,
        referredUser: makeUser({ id: "u2", email: "bob@example.com", stripeCardFingerprint: "fp_123" }),
      })
    ).toEqual({ allowed: false, reason: "SELF_REFERRAL_CARD_FINGERPRINT" });

    expect(
      checkAntiSelfReferral({
        referrerUser: referrer,
        referredUser: makeUser({ id: "u2", email: "bob@example.com" }),
        ipHash: "ip_abc",
        referrerRecentIpHashes: ["ip_xyz", "ip_abc"],
      })
    ).toEqual({ allowed: false, reason: "SELF_REFERRAL_IP_MATCH" });

    expect(
      checkAntiSelfReferral({
        referrerUser: referrer,
        referredUser: makeUser({ id: "u2", email: "bob@example.com", stripeCardFingerprint: "fp_999" }),
        ipHash: "ip_different",
        referrerRecentIpHashes: ["ip_abc"],
      })
    ).toEqual({ allowed: true });
  });

  it("awards 50% of true net on Season Pass and strictly 0% on LIM fee invoices", async () => {
    const fakeDb = createFakeReferralDb({
      referrer: {
        id: "ref-1",
        email: "referrer@example.com",
        normalizedEmail: "referrer@example.com",
        stripeCardFingerprint: "fp_ref",
        deletedAt: null,
      },
    });
    const referred = makeUser({
      id: "user-2",
      email: "friend@example.com",
      referredByUserId: "ref-1",
      stripeCardFingerprint: "fp_friend",
    });

    const limFeeRes = await recordReferralCommissionForInvoice(
      fakeDb.tx,
      makeInvoice({ kind: "lim_service_fee" }),
      referred
    );
    expect(limFeeRes).toEqual({ created: false, reason: "NON_COMMISSIONABLE_INVOICE_KIND" });
    expect(fakeDb.insertedValues).toHaveLength(0);

    const passRes = await recordReferralCommissionForInvoice(
      fakeDb.tx,
      makeInvoice({ kind: "season_pass_solo", grossAmountCents: 1900, vatAmountCents: 303, morFeeCents: 145 }),
      referred
    );
    // net = 1900 - 303 - 145 = 1452; 50% = 726
    expect(passRes).toEqual({ created: true, commissionCents: 726 });
    expect(fakeDb.insertedValues[0]).toMatchObject({
      referrerUserId: "ref-1",
      referredUserId: "user-2",
      netBasisCents: 1452,
      commissionCents: 726,
      status: "held",
    });
  });

  it("claws back both held and payable commissions to refunded, and flags paid for manual recovery", async () => {
    const now = new Date("2026-12-26T00:00:00Z");

    const heldDb = createFakeReferralDb({
      existingCommission: { id: "c-held", invoiceId: "inv-1", status: "held", commissionCents: 726 },
    });
    expect(await clawbackReferralCommissionForInvoice(heldDb.tx, "inv-1", now)).toEqual({
      action: "clawed_back",
      commissionId: "c-held",
      previousStatus: "held",
    });
    expect(heldDb.updatedValues[0]).toEqual({ status: "refunded", refundedAt: now });

    const payableDb = createFakeReferralDb({
      existingCommission: { id: "c-pay", invoiceId: "inv-2", status: "payable", commissionCents: 726 },
    });
    expect(await clawbackReferralCommissionForInvoice(payableDb.tx, "inv-2", now)).toEqual({
      action: "clawed_back",
      commissionId: "c-pay",
      previousStatus: "payable",
    });
    expect(payableDb.updatedValues[0]).toEqual({ status: "refunded", refundedAt: now });

    const paidDb = createFakeReferralDb({
      existingCommission: { id: "c-paid", invoiceId: "inv-3", status: "paid", commissionCents: 726 },
    });
    expect(await clawbackReferralCommissionForInvoice(paidDb.tx, "inv-3", now)).toEqual({
      action: "manual_recovery_required",
      commissionId: "c-paid",
      commissionCents: 726,
    });
    expect(paidDb.updatedValues).toHaveLength(0);
  });
});
