import { afterEach, describe, expect, it } from "vitest";
import type { LedgerEntry } from "@/db/schema";
import {
  assertLimAllowedForPact,
  buildLimMonthlyIdempotencyKey,
  computeLimMonthlyCharge,
  computeRealizedPotCents,
  computeSettledPrincipalByUser,
  getBillingMonthUtc,
  groupUnpaidWeeklyPenaltiesByMember,
} from "@/lib/engine/lim-billing";
import {
  allocateIntegerShares,
  calculatePactSettlement,
  computeMinimalTransfers,
} from "@/lib/engine/payout";
import { createStripeRefund } from "@/lib/payments/stripe";
import {
  computeDefaultCreditUnits,
  getPresetById,
  pactRulesSchema,
  stampServerPactRules,
} from "@/lib/presets";

const ORIGINAL_LIM_FLAG = process.env.ENABLE_LIM_P2P_POTS;
const ORIGINAL_FEE_PCT = process.env.PLATFORM_LIM_FEE_PCT;

afterEach(() => {
  if (ORIGINAL_LIM_FLAG === undefined) delete process.env.ENABLE_LIM_P2P_POTS;
  else process.env.ENABLE_LIM_P2P_POTS = ORIGINAL_LIM_FLAG;

  if (ORIGINAL_FEE_PCT === undefined) delete process.env.PLATFORM_LIM_FEE_PCT;
  else process.env.PLATFORM_LIM_FEE_PCT = ORIGINAL_FEE_PCT;
});

function ledgerRow(
  overrides: Partial<
    Pick<
      LedgerEntry,
      | "id"
      | "pactId"
      | "userId"
      | "type"
      | "status"
      | "amountCents"
      | "principalAmountCents"
      | "billingMonth"
      | "createdAt"
    >
  >
) {
  return {
    id: overrides.id ?? "le-1",
    pactId: overrides.pactId ?? "p-1",
    userId: overrides.userId ?? "u-1",
    type: overrides.type ?? "lim_monthly_charge",
    status: overrides.status ?? "settled",
    amountCents: overrides.amountCents ?? 0,
    principalAmountCents: overrides.principalAmountCents ?? 0,
    billingMonth: overrides.billingMonth ?? "2026-11",
    createdAt: overrides.createdAt ?? new Date("2026-11-15T00:00:00Z"),
  };
}

describe("Double-entry realized-pot invariant [K-01]", () => {
  it("counts ONLY settled lim_monthly_charge principal minus settled refund/clawback minus pending/settled payout", () => {
    const rows = [
      // Realized settled principal: 6000 + 4000 = 10000 (fees excluded!)
      ledgerRow({ userId: "u1", type: "lim_monthly_charge", status: "settled", amountCents: 6600, principalAmountCents: 6000 }),
      ledgerRow({ userId: "u2", type: "lim_monthly_charge", status: "settled", amountCents: 4400, principalAmountCents: 4000 }),
      // Ignored non-realized / non-principal rows
      ledgerRow({ userId: "u3", type: "weekly_penalty", status: "pending", amountCents: 5000, principalAmountCents: 5000 }),
      ledgerRow({ userId: "u3", type: "weekly_penalty", status: "settled", amountCents: 5000, principalAmountCents: 5000 }),
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "pending", amountCents: 2200, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "grace_period", amountCents: 2200, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "defaulted", amountCents: 2200, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "failed", amountCents: 2200, principalAmountCents: 2000 }),
      // Refunded/disputed collected charges paired with offsetting settled refund/clawback rows (net 0)
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "refunded", amountCents: 2200, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "refund", status: "settled", amountCents: 2000, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "disputed", amountCents: 2200, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u3", type: "dispute_clawback", status: "settled", amountCents: 2000, principalAmountCents: 2000 }),
      ledgerRow({ userId: "u1", type: "platform_fee", status: "settled", amountCents: 600, principalAmountCents: 600 }),
      ledgerRow({ userId: "u1", type: "ez_settlement", status: "settled", amountCents: 3000, principalAmountCents: 3000 }),
      // Pending refund/clawback ignored; settled refund/clawback deducted
      ledgerRow({ userId: "u2", type: "refund", status: "pending", amountCents: 1000, principalAmountCents: 1000 }),
      ledgerRow({ userId: "u2", type: "refund", status: "settled", amountCents: 1500, principalAmountCents: 1500 }),
      ledgerRow({ userId: "u1", type: "dispute_clawback", status: "settled", amountCents: 500, principalAmountCents: 500 }),
      // Payouts: pending & settled deducted, failed ignored
      ledgerRow({ userId: "u4", type: "payout", status: "failed", amountCents: 900, principalAmountCents: 900 }),
      ledgerRow({ userId: "u4", type: "payout", status: "pending", amountCents: 1000, principalAmountCents: 0 }),
      ledgerRow({ userId: "u5", type: "payout", status: "settled", amountCents: 2000, principalAmountCents: 0 }),
    ];

    // 10000 - 1500 - 500 - 1000 - 2000 = 5000
    expect(computeRealizedPotCents(rows)).toBe(5000);

    const byUser = computeSettledPrincipalByUser(rows);
    expect(byUser.get("u1")).toBe(5500);
    expect(byUser.get("u2")).toBe(2500);
    expect(byUser.get("u3")).toBe(0);
  });

  it("does NOT double-deduct when Alice's charge flips to refunded with a settled refund row [RT-K03-A]", () => {
    const rows = [
      ledgerRow({ id: "c-alice", userId: "alice", type: "lim_monthly_charge", status: "refunded", amountCents: 11000, principalAmountCents: 10000 }),
      ledgerRow({ id: "r-alice", userId: "alice", type: "refund", status: "settled", amountCents: 10000, principalAmountCents: 10000 }),
      ledgerRow({ id: "c-bob", userId: "bob", type: "lim_monthly_charge", status: "settled", amountCents: 11000, principalAmountCents: 10000 }),
    ];
    expect(computeRealizedPotCents(rows)).toBe(10000);
    const byUser = computeSettledPrincipalByUser(rows);
    expect(byUser.get("alice")).toBe(0);
    expect(byUser.get("bob")).toBe(10000);
  });

  it("does NOT double-deduct when Alice's charge flips to disputed with a settled dispute_clawback row [RT-K03-A]", () => {
    const rows = [
      ledgerRow({ id: "c-alice", userId: "alice", type: "lim_monthly_charge", status: "disputed", amountCents: 11000, principalAmountCents: 10000 }),
      ledgerRow({ id: "d-alice", userId: "alice", type: "dispute_clawback", status: "settled", amountCents: 10000, principalAmountCents: 10000 }),
      ledgerRow({ id: "c-bob", userId: "bob", type: "lim_monthly_charge", status: "settled", amountCents: 11000, principalAmountCents: 10000 }),
    ];
    expect(computeRealizedPotCents(rows)).toBe(10000);
    const byUser = computeSettledPrincipalByUser(rows);
    expect(byUser.get("alice")).toBe(0);
    expect(byUser.get("bob")).toBe(10000);
  });

  it("handles partial refund while charge remains settled [RT-K03-A]", () => {
    const rows = [
      ledgerRow({ id: "c-alice", userId: "alice", type: "lim_monthly_charge", status: "settled", amountCents: 11000, principalAmountCents: 10000 }),
      ledgerRow({ id: "r-alice", userId: "alice", type: "refund", status: "settled", amountCents: 5000, principalAmountCents: 5000 }),
      ledgerRow({ id: "c-bob", userId: "bob", type: "lim_monthly_charge", status: "settled", amountCents: 11000, principalAmountCents: 10000 }),
    ];
    expect(computeRealizedPotCents(rows)).toBe(15000);
    const byUser = computeSettledPrincipalByUser(rows);
    expect(byUser.get("alice")).toBe(5000);
    expect(byUser.get("bob")).toBe(10000);
  });

  it("clamps realized pot and per-user principal to >= 0 on excessive clawbacks/payouts", () => {
    const rows = [
      ledgerRow({ userId: "u1", type: "lim_monthly_charge", status: "settled", principalAmountCents: 1000 }),
      ledgerRow({ userId: "u1", type: "dispute_clawback", status: "settled", principalAmountCents: 5000 }),
    ];
    expect(computeRealizedPotCents(rows)).toBe(0);
    expect(computeSettledPrincipalByUser(rows).get("u1")).toBe(0);
  });

  it("forwards optional metadata in mock createStripeRefund [RT-K03-B]", async () => {
    const refund = await createStripeRefund({
      paymentIntentId: "pi_mock_123",
      amountCents: 2500,
      idempotencyKey: "refund_meta_test",
      metadata: { pactId: "p-1", chargeId: "c-1" },
    });
    expect(refund.mock).toBe(true);
    expect(refund.metadata).toEqual({ pactId: "p-1", chargeId: "c-1" });
  });
});

describe("BaFin / ZAG regulatory gate [K-02]", () => {
  it("blocks LIM when ENABLE_LIM_P2P_POTS is unset/false and allows EZ-Mode", () => {
    delete process.env.ENABLE_LIM_P2P_POTS;
    expect(assertLimAllowedForPact("ez_mode", "group_pot")).toEqual({ ok: true });
    expect(assertLimAllowedForPact("locked_in_mode", "low_miss_split")).toMatchObject({
      ok: false,
      code: "LIM_DISABLED",
    });

    process.env.ENABLE_LIM_P2P_POTS = "false";
    expect(assertLimAllowedForPact("locked_in_mode", "tie_breaker_workouts")).toMatchObject({
      ok: false,
      code: "LIM_DISABLED",
    });
  });

  it("blocks LIM group_pot and charity even when enabled; allows low_miss_split and tie_breaker_workouts", () => {
    process.env.ENABLE_LIM_P2P_POTS = "true";
    expect(assertLimAllowedForPact("locked_in_mode", "group_pot")).toMatchObject({
      ok: false,
      code: "LIM_PAYOUT_RULE_UNSUPPORTED",
    });
    expect(assertLimAllowedForPact("locked_in_mode", "charity")).toMatchObject({
      ok: false,
      code: "LIM_PAYOUT_RULE_UNSUPPORTED",
    });
    expect(assertLimAllowedForPact("locked_in_mode", "low_miss_split")).toEqual({ ok: true });
    expect(assertLimAllowedForPact("locked_in_mode", "tie_breaker_workouts")).toEqual({ ok: true });
  });
});

describe("Server-side fee stamping, caps & missed-cron recovery [H-01, H-07]", () => {
  it("overwrites client-supplied platformFeePct and forces dropOffFeeCents = 0", () => {
    process.env.PLATFORM_LIM_FEE_PCT = "12";
    const presetRules = getPresetById("standard_pact").defaults.rules;

    const stamped = stampServerPactRules({
      ...presetRules,
      platformFeePct: 0,
    });
    expect(stamped.platformFeePct).toBe(12);
    expect(stamped.dropOffFeeCents).toBe(0);

    const parsed = pactRulesSchema.parse({
      ...presetRules,
      platformFeePct: 99,
    });
    expect(parsed.platformFeePct).toBe(12);
    expect(parsed.dropOffFeeCents).toBe(0);

    // Rejects illegal non-zero dropOffFeeCents and out-of-range caps/grace
    expect(
      pactRulesSchema.safeParse({ ...presetRules, dropOffFeeCents: 500 }).success
    ).toBe(false);
    expect(
      pactRulesSchema.safeParse({ ...presetRules, maxMonthlyPenaltyCents: 500 }).success
    ).toBe(false);
    expect(
      pactRulesSchema.safeParse({ ...presetRules, gracePeriodHours: 24 }).success
    ).toBe(false);
  });

  it("clamps PLATFORM_LIM_FEE_PCT and enforces maxMonthlyPenaltyCents in computeLimMonthlyCharge", () => {
    expect(
      computeLimMonthlyCharge({
        unpaidPrincipalCents: 25000,
        alreadyBilledPrincipalInMonthCents: 15000,
        maxMonthlyPenaltyCents: 20000,
        platformFeePct: 10,
      })
    ).toEqual({
      principalAmountCents: 5000,
      feeAmountCents: 500,
      totalChargeCents: 5500,
      waivedByCapCents: 20000,
    });

    // When cap already reached, charges 0 and waives everything
    expect(
      computeLimMonthlyCharge({
        unpaidPrincipalCents: 4000,
        alreadyBilledPrincipalInMonthCents: 20000,
        maxMonthlyPenaltyCents: 20000,
        platformFeePct: 10,
      })
    ).toEqual({
      principalAmountCents: 0,
      feeAmountCents: 0,
      totalChargeCents: 0,
      waivedByCapCents: 4000,
    });

    // Fee pct clamped at 25%
    expect(
      computeLimMonthlyCharge({
        unpaidPrincipalCents: 1000,
        alreadyBilledPrincipalInMonthCents: 0,
        maxMonthlyPenaltyCents: 20000,
        platformFeePct: 99,
      }).feeAmountCents
    ).toBe(250);
  });

  it("groups ALL unpaid prior-month weekly penalties to recover missed cron days [H-07]", () => {
    expect(getBillingMonthUtc(new Date("2026-12-26T00:00:00Z"))).toBe("2026-12");
    expect(buildLimMonthlyIdempotencyKey("p1", "u1", "2026-10")).toBe("lim:p1:u1:2026-10");

    const groups = groupUnpaidWeeklyPenaltiesByMember(
      [
        ledgerRow({ id: "oct-1", pactId: "p1", userId: "u1", type: "weekly_penalty", status: "pending", amountCents: 2000, billingMonth: "2026-10" }),
        ledgerRow({ id: "oct-2", pactId: "p1", userId: "u1", type: "weekly_penalty", status: "pending", amountCents: 1000, billingMonth: "2026-10" }),
        ledgerRow({ id: "nov-1", pactId: "p1", userId: "u1", type: "weekly_penalty", status: "pending", amountCents: 2000, billingMonth: "2026-11" }),
        ledgerRow({ id: "dec-skip", pactId: "p1", userId: "u1", type: "weekly_penalty", status: "pending", amountCents: 2000, billingMonth: "2026-12" }),
        ledgerRow({ id: "paid-skip", pactId: "p1", userId: "u1", type: "weekly_penalty", status: "settled", amountCents: 2000, billingMonth: "2026-10" }),
      ],
      "2026-12"
    );

    expect(groups).toEqual([
      { pactId: "p1", userId: "u1", billingMonth: "2026-10", entryIds: ["oct-1", "oct-2"], principalCents: 3000 },
      { pactId: "p1", userId: "u1", billingMonth: "2026-11", entryIds: ["nov-1"], principalCents: 2000 },
    ]);
  });
});

describe("Hamilton allocator, tie-breaks, health bonus, EZ-settle & allTiedRefund [M-02 / M-03]", () => {
  it("allocateIntegerShares guarantees exact sum with zero cent drift", () => {
    const split3 = allocateIntegerShares(1000, [
      { userId: "a", weight: 1 },
      { userId: "b", weight: 1 },
      { userId: "c", weight: 1 },
    ]);
    expect([...split3.values()].reduce((s, v) => s + v, 0)).toBe(1000);
    expect(split3.get("a")).toBe(334);
    expect(split3.get("b")).toBe(333);
    expect(split3.get("c")).toBe(333);

    const weighted = allocateIntegerShares(10001, [
      { userId: "u1", weight: 130 },
      { userId: "u2", weight: 115 },
      { userId: "u3", weight: 100 },
    ]);
    expect([...weighted.values()].reduce((s, v) => s + v, 0)).toBe(10001);
  });

  it("computeMinimalTransfers minimizes P2P settlements cleanly", () => {
    const balances = new Map([
      ["alice", -3000],
      ["bob", -1000],
      ["charlie", 4000],
    ]);
    expect(computeMinimalTransfers(balances)).toEqual([
      { fromUserId: "alice", toUserId: "charlie", amountCents: 3000 },
      { fromUserId: "bob", toUserId: "charlie", amountCents: 1000 },
    ]);
  });

  it("breaks ties by higher individual weekly target in tie_breaker_workouts", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "ez_mode", payoutRule: "tie_breaker_workouts", penaltyCents: 2000 },
      members: [
        { userId: "low-target", status: "active", targetWorkoutsPerWeek: 2, sickCreditsAllowance: 4, sickCreditsUsed: 0 },
        { userId: "high-target", status: "active", targetWorkoutsPerWeek: 4, sickCreditsAllowance: 4, sickCreditsUsed: 0 },
        { userId: "loser", status: "active", targetWorkoutsPerWeek: 2, sickCreditsAllowance: 4, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "low-target", completedUnits: 8, missedUnits: 0, penaltyCents: 0 },
        { userId: "high-target", completedUnits: 16, missedUnits: 0, penaltyCents: 0 },
        { userId: "loser", completedUnits: 4, missedUnits: 4, penaltyCents: 4000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [],
    });

    expect(result.allTiedRefund).toBe(false);
    expect(result.winnerUserIds).toEqual(["high-target"]);
    expect(result.payouts).toEqual([{ userId: "high-target", amountCents: 4000 }]);
    expect(result.openTransfers).toEqual([
      { fromUserId: "loser", toUserId: "high-target", amountCents: 4000 },
    ]);
  });

  it("splits realized LIM pot equally with zero Art. 9 sick-credit leakage and excludes defaulted member [RT-K01]", () => {
    const baseInput = {
      pact: { stakeMode: "locked_in_mode" as const, payoutRule: "low_miss_split" as const, penaltyCents: 2000 },
      evaluations: [
        { userId: "u1", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "u2", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "u3", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "u4", completedUnits: 0, missedUnits: 6, penaltyCents: 6000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [
        // Realized pot = 1000 cents (ignores u4 theoretical 6000)
        ledgerRow({ userId: "u4", type: "lim_monthly_charge", status: "settled", amountCents: 1100, principalAmountCents: 1000 }),
        ledgerRow({ userId: "u4", type: "weekly_penalty", status: "pending", amountCents: 6000, principalAmountCents: 6000 }),
      ],
    };

    const runA = calculatePactSettlement({
      ...baseInput,
      members: [
        { userId: "u1", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
        { userId: "u2", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 10 },
        { userId: "u3", status: "defaulted", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
        { userId: "u4", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 4, sickCreditsUsed: 0 },
      ],
    });

    const runB = calculatePactSettlement({
      ...baseInput,
      members: [
        { userId: "u1", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 10 },
        { userId: "u2", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
        { userId: "u3", status: "defaulted", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
        { userId: "u4", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 4, sickCreditsUsed: 0 },
      ],
    });

    expect(runA.distributablePotCents).toBe(1000);
    expect(runA.theoreticalPotCents).toBe(6000);
    expect(runA.winnerUserIds).toEqual(["u1", "u2"]);
    expect(runA.members.find((m) => m.userId === "u3")?.eligible).toBe(false);
    expect(runA.members.find((m) => m.userId === "u1")?.healthBonusWeightPct).toBe(100);
    expect(runA.members.find((m) => m.userId === "u2")?.healthBonusWeightPct).toBe(100);
    expect(runA.payouts).toEqual([
      { userId: "u1", amountCents: 500 },
      { userId: "u2", amountCents: 500 },
    ]);
    // Swapping sickCreditsUsed produces byte-identical winners and payouts.
    expect(runB.winnerUserIds).toEqual(runA.winnerUserIds);
    expect(runB.payouts).toEqual(runA.payouts);
  });

  it("never breaks tie_breaker_workouts ties using unusedSickCredits [RT-K01]", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "locked_in_mode", payoutRule: "tie_breaker_workouts", penaltyCents: 2000 },
      members: [
        { userId: "a", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
        { userId: "b", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 9 },
        { userId: "loser", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 10, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "a", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "b", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "loser", completedUnits: 0, missedUnits: 6, penaltyCents: 6000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [
        ledgerRow({ userId: "loser", type: "lim_monthly_charge", status: "settled", amountCents: 4400, principalAmountCents: 4000 }),
      ],
      volumeByUserKg: { a: 10000, b: 10000 },
    });

    expect(result.winnerUserIds).toEqual(["a", "b"]);
    expect(result.payouts).toEqual([
      { userId: "a", amountCents: 2000 },
      { userId: "b", amountCents: 2000 },
    ]);
  });

  it("returns 0 credit for zero/negative duration even when half-credits are disabled [RT-H10]", () => {
    expect(computeDefaultCreditUnits("gym", 0, false)).toBe(0);
    expect(computeDefaultCreditUnits("gym", -15, false)).toBe(0);
    expect(computeDefaultCreditUnits("gym", 45, false)).toBe(2);
  });

  it("reduces EZ-Mode open transfers ONLY for confirmed settlements (ignores pending/declined)", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "ez_mode", payoutRule: "low_miss_split", penaltyCents: 2000 },
      members: [
        { userId: "alice", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "bob", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "alice", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "bob", completedUnits: 2, missedUnits: 4, penaltyCents: 4000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [],
      ezSettlements: [
        { fromUserId: "bob", toUserId: "alice", amountCents: 1500, status: "confirmed" },
        { fromUserId: "bob", toUserId: "alice", amountCents: 1000, status: "pending_confirmation" },
        { fromUserId: "bob", toUserId: "alice", amountCents: 500, status: "declined" },
      ],
    });

    expect(result.openTransfers).toEqual([
      { fromUserId: "bob", toUserId: "alice", amountCents: 2500 },
    ]);
  });

  it("triggers allTiedRefund pro-rata summing strictly to realized pot (0 cents retained) [M-03]", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "locked_in_mode", payoutRule: "low_miss_split", penaltyCents: 2000 },
      members: [
        { userId: "u1", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "u2", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "u3", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "u1", completedUnits: 4, missedUnits: 2, penaltyCents: 2000 },
        { userId: "u2", completedUnits: 4, missedUnits: 2, penaltyCents: 2000 },
        { userId: "u3", completedUnits: 4, missedUnits: 2, penaltyCents: 2000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [
        ledgerRow({ userId: "u1", type: "lim_monthly_charge", status: "settled", principalAmountCents: 1001 }),
        ledgerRow({ userId: "u2", type: "lim_monthly_charge", status: "settled", principalAmountCents: 1001 }),
        ledgerRow({ userId: "u3", type: "lim_monthly_charge", status: "settled", principalAmountCents: 1001 }),
      ],
    });

    expect(result.allTiedRefund).toBe(true);
    expect(result.payouts).toEqual([]);
    expect(result.refunds.reduce((s, r) => s + r.amountCents, 0)).toBe(3003);
    expect(result.refunds).toHaveLength(3);
  });

  it("distributes defaulted loser's settled principal to tied surviving winners instead of refunding loser", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "locked_in_mode", payoutRule: "low_miss_split", penaltyCents: 2000 },
      members: [
        { userId: "u1", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "u2", status: "active", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "loser", status: "defaulted", targetWorkoutsPerWeek: 3, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "u1", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "u2", completedUnits: 6, missedUnits: 0, penaltyCents: 0 },
        { userId: "loser", completedUnits: 0, missedUnits: 6, penaltyCents: 6000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [
        ledgerRow({ userId: "loser", type: "lim_monthly_charge", status: "settled", principalAmountCents: 4000 }),
      ],
    });

    expect(result.allTiedRefund).toBe(false);
    expect(result.refunds).toEqual([]);
    expect(result.winnerUserIds).toEqual(["u1", "u2"]);
    expect(result.payouts).toEqual([
      { userId: "u1", amountCents: 2000 },
      { userId: "u2", amountCents: 2000 },
    ]);
  });

  it("breaks ties in low_miss_split by higher individual weekly target", () => {
    const result = calculatePactSettlement({
      pact: { stakeMode: "locked_in_mode", payoutRule: "low_miss_split", penaltyCents: 2000 },
      members: [
        { userId: "beginner", status: "active", targetWorkoutsPerWeek: 2, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
        { userId: "veteran", status: "active", targetWorkoutsPerWeek: 5, sickCreditsAllowance: 0, sickCreditsUsed: 0 },
      ],
      evaluations: [
        { userId: "beginner", completedUnits: 2, missedUnits: 2, penaltyCents: 2000 },
        { userId: "veteran", completedUnits: 8, missedUnits: 2, penaltyCents: 2000 },
      ],
      makeUpSlots: [],
      ledgerEntries: [
        ledgerRow({ userId: "beginner", type: "lim_monthly_charge", status: "settled", principalAmountCents: 2000 }),
        ledgerRow({ userId: "veteran", type: "lim_monthly_charge", status: "settled", principalAmountCents: 2000 }),
      ],
    });

    expect(result.allTiedRefund).toBe(false);
    expect(result.winnerUserIds).toEqual(["veteran"]);
    expect(result.payouts).toEqual([{ userId: "veteran", amountCents: 4000 }]);
  });
});

