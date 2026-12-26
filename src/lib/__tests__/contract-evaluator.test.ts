import { describe, expect, it } from "vitest";
import type { FreezeRequest, MakeUpCredit, PactRules, Workout } from "@/db/schema";
import {
  assertValidStartDate,
  checkPactStartReadiness,
  computeRulesHash,
  getTodayDateInTimezone,
  isValidIsoDate,
  type PactContractInput,
} from "@/lib/engine/contract";
import {
  addDaysToIsoDate,
  computePenaltyForMissedUnits,
  evaluateMemberWeek,
  getCurrentWeekIndex,
  getWeekBounds,
  getWeekFinalizationReadyAt,
  getWeekIndexForDate,
  isWeekReadyToFinalize,
  isWithinLateGraceWindow,
  reconcileWeekWithMakeUps,
  resolveMakeUpBankForWeek,
} from "@/lib/engine/evaluator";
import {
  ALL_WORKOUT_CATEGORIES,
  WORKOUT_CATEGORIES,
  computeDefaultCreditUnits,
  computeSickCreditsAllowance,
  getPresetById,
  isCategoryAllowed,
} from "@/lib/presets";
import { inferCategoryFromWorkout } from "@/lib/workouts-ingest";

function baseRules(overrides: Partial<PactRules> = {}): PactRules {
  return {
    ...getPresetById("standard_pact").defaults.rules,
    ...overrides,
  };
}

function makeWorkout(
  overrides: Partial<
    Pick<
      Workout,
      | "id"
      | "localDate"
      | "performedAt"
      | "source"
      | "workoutCategory"
      | "creditUnits"
      | "durationMinutes"
      | "status"
    >
  > = {}
) {
  return {
    id: overrides.id ?? "w-1",
    localDate: overrides.localDate ?? "2027-01-04",
    performedAt: overrides.performedAt ?? new Date("2027-01-04T10:00:00.000Z"),
    source: overrides.source ?? "photo",
    workoutCategory: overrides.workoutCategory ?? "gym",
    creditUnits: overrides.creditUnits ?? 2,
    durationMinutes: overrides.durationMinutes ?? 60,
    status: overrides.status ?? "verified",
  };
}

function makeFreeze(
  overrides: Partial<Pick<FreezeRequest, "type" | "weekIndex" | "durationWeeks" | "status">> = {}
) {
  return {
    type: overrides.type ?? "vacation",
    weekIndex: overrides.weekIndex ?? 0,
    durationWeeks: overrides.durationWeeks ?? 1,
    status: overrides.status ?? "approved",
  };
}

function makeCredit(
  overrides: Partial<
    Pick<
      MakeUpCredit,
      "id" | "sourceWeekIndex" | "expiresAfterWeekIndex" | "creditUnits" | "status" | "createdAt"
    >
  > = {}
) {
  return {
    id: overrides.id ?? "c-1",
    sourceWeekIndex: overrides.sourceWeekIndex ?? 0,
    expiresAfterWeekIndex: overrides.expiresAfterWeekIndex ?? 2,
    creditUnits: overrides.creditUnits ?? 2,
    status: overrides.status ?? "open",
    createdAt: overrides.createdAt ?? new Date("2027-01-11T00:00:00.000Z"),
  };
}

describe("Contract rulesHash & startDate guards", () => {
  it("computes deterministic canonical rulesHash regardless of array/key order, title trim, or currency case", () => {
    const inputA: PactContractInput = {
      title: "  Winter Arc  ",
      stakeMode: "ez_mode",
      payoutRule: "low_miss_split",
      durationWeeks: 13,
      workoutsPerWeek: 3,
      penaltyCents: 2000,
      currency: "eur",
      startDate: "2027-02-01",
      rulesJson: baseRules({
        allowedSources: ["strava", "photo", "hevy"],
        allowedCategories: ["yoga", "gym", "hike"],
      }),
    };

    const rulesReordered = Object.fromEntries(
      Object.entries(
        baseRules({
          allowedSources: ["hevy", "photo", "strava"],
          allowedCategories: ["hike", "gym", "yoga"],
        })
      ).reverse()
    ) as PactRules;

    const inputB: PactContractInput = {
      ...inputA,
      title: "Winter Arc",
      currency: "EUR",
      rulesJson: rulesReordered,
    };

    const hashA = computeRulesHash(inputA);
    const hashB = computeRulesHash(inputB);

    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);

    const hashChanged = computeRulesHash({ ...inputA, penaltyCents: 2500 });
    expect(hashChanged).not.toBe(hashA);
  });

  it("distinguishes omitted vs present allowedCategories in rulesHash", () => {
    const withoutCats = baseRules();
    delete withoutCats.allowedCategories;
    const withCats = baseRules({ allowedCategories: ["gym"] });

    const base: Omit<PactContractInput, "rulesJson"> = {
      title: "Test",
      stakeMode: "ez_mode",
      payoutRule: "low_miss_split",
      durationWeeks: 12,
      workoutsPerWeek: 3,
      penaltyCents: 1500,
      currency: "EUR",
      startDate: "2027-02-01",
    };

    expect(computeRulesHash({ ...base, rulesJson: withoutCats })).not.toBe(
      computeRulesHash({ ...base, rulesJson: withCats })
    );
  });

  it("assertValidStartDate rejects past/invalid dates and accepts today/future respecting timezone [K-01]", () => {
    const fixedNow = new Date("2026-12-26T00:30:00.000Z"); // Berlin: 2026-12-26, New York: 2026-12-25
    expect(getTodayDateInTimezone("Europe/Berlin", fixedNow)).toBe("2026-12-26");
    expect(getTodayDateInTimezone("America/New_York", fixedNow)).toBe("2026-12-25");

    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2028-02-29")).toBe(true);
    expect(assertValidStartDate("not-a-date", "UTC", fixedNow)).toMatchObject({
      ok: false,
      code: "INVALID_START_DATE",
    });
    expect(assertValidStartDate("2026-12-25", "Europe/Berlin", fixedNow)).toMatchObject({
      ok: false,
      code: "PAST_START_DATE",
    });
    expect(assertValidStartDate("2026-12-25", "America/New_York", fixedNow)).toEqual({
      ok: true,
    });
    expect(assertValidStartDate("2026-12-26", "Europe/Berlin", fixedNow)).toEqual({
      ok: true,
    });
    expect(assertValidStartDate("2027-01-01", "Europe/Berlin", fixedNow)).toEqual({
      ok: true,
    });
  });

  it("checkPactStartReadiness catches min members, unsigned, rulesHash mismatch, LIM card, and Day-1 mirror", () => {
    const pact = {
      stakeMode: "locked_in_mode" as const,
      rulesHash: "hash-v1",
      rulesJson: baseRules({ requireDay1MirrorPhoto: true }),
    };

    const res = checkPactStartReadiness(pact, [
      {
        userId: "u1",
        status: "invited",
        signedRulesHash: "hash-old",
        signedAt: null,
        limPaymentReady: false,
        day1MirrorUploaded: false,
      },
    ]);

    expect(res.ready).toBe(false);
    const codes = res.blockers.map((b) => b.code);
    expect(codes).toContain("MIN_MEMBERS_NOT_MET");
    expect(codes).toContain("MEMBER_SIGNATURE_PENDING");
    expect(codes).toContain("LIM_PAYMENT_NOT_READY");
    expect(codes).toContain("DAY1_MIRROR_PENDING");

    const mismatch = checkPactStartReadiness(pact, [
      {
        userId: "u1",
        status: "signed",
        signedRulesHash: "hash-old",
        signedAt: new Date(),
        limPaymentReady: true,
        day1MirrorUploaded: true,
      },
      {
        userId: "u2",
        status: "signed",
        signedRulesHash: "hash-v1",
        signedAt: new Date(),
        limPaymentReady: true,
        day1MirrorUploaded: true,
      },
    ]);
    expect(mismatch.ready).toBe(false);
    expect(mismatch.blockers.map((b) => b.code)).toEqual(["RULES_HASH_MISMATCH"]);

    const ready = checkPactStartReadiness(pact, [
      {
        userId: "u1",
        status: "signed",
        signedRulesHash: "hash-v1",
        signedAt: new Date(),
        limPaymentReady: true,
        day1MirrorUploaded: true,
      },
      {
        userId: "u2",
        status: "signed",
        signedRulesHash: "hash-v1",
        signedAt: new Date(),
        limPaymentReady: true,
        day1MirrorUploaded: true,
      },
    ]);
    expect(ready.ready).toBe(true);
    expect(ready.eligibleMemberCount).toBe(2);
  });
});

describe("10 sport categories & half-unit credit rules", () => {
  it("exposes all 10 canonical workout categories and maps workout hints deterministically", () => {
    expect(ALL_WORKOUT_CATEGORIES).toHaveLength(10);
    expect(WORKOUT_CATEGORIES.map((c) => c.id)).toEqual(ALL_WORKOUT_CATEGORIES);

    expect(inferCategoryFromWorkout("Push Day", null)).toBe("gym");
    expect(inferCategoryFromWorkout("Morning Tempo Run", null)).toBe("cardio");
    expect(inferCategoryFromWorkout("Reformer Studio Class", null)).toBe("pilates");
    expect(inferCategoryFromWorkout("Morning Yoga Flow", null)).toBe("yoga");
    expect(inferCategoryFromWorkout("Alps Summit Trail", null)).toBe("hike");
    expect(inferCategoryFromWorkout("Bouldering V5", null)).toBe("climb");
    expect(inferCategoryFromWorkout("Padel Match", null)).toBe("racket");
    expect(inferCategoryFromWorkout("Pool Laps", null)).toBe("swim");
    expect(inferCategoryFromWorkout("Boxing Sparring", null)).toBe("dance");
    expect(inferCategoryFromWorkout("Bodyweight Living Room", null)).toBe("home");
  });

  it("enforces hike, home, pilates/yoga, and standard category half-unit thresholds", () => {
    // Hike: 120m = 1.0 (2), 60m = 0.5 (1), <60m = 0
    expect(computeDefaultCreditUnits("hike", 120, true)).toBe(2);
    expect(computeDefaultCreditUnits("hike", 119, true)).toBe(1);
    expect(computeDefaultCreditUnits("hike", 60, true)).toBe(1);
    expect(computeDefaultCreditUnits("hike", 59, true)).toBe(0);

    // Home: capped at 0.5 (1) even for long workouts
    expect(computeDefaultCreditUnits("home", 120, true)).toBe(1);
    expect(computeDefaultCreditUnits("home", 25, true)).toBe(1);
    expect(computeDefaultCreditUnits("home", 24, true)).toBe(0);

    // Pilates & Yoga: 45m = 1.0 (2), 20m = 0.5 (1), <20m = 0
    for (const cat of ["pilates", "yoga"] as const) {
      expect(computeDefaultCreditUnits(cat, 45, true)).toBe(2);
      expect(computeDefaultCreditUnits(cat, 44, true)).toBe(1);
      expect(computeDefaultCreditUnits(cat, 20, true)).toBe(1);
      expect(computeDefaultCreditUnits(cat, 19, true)).toBe(0);
    }

    // Other categories: 45m = 1.0 (2), 25m = 0.5 (1), <25m = 0
    for (const cat of ["gym", "cardio", "climb", "racket", "swim", "dance"] as const) {
      expect(computeDefaultCreditUnits(cat, 45, true)).toBe(2);
      expect(computeDefaultCreditUnits(cat, 25, true)).toBe(1);
      expect(computeDefaultCreditUnits(cat, 24, true)).toBe(0);
    }

    // When half-credit disabled, defaults to full credit (2) if minDurationMinutes satisfied
    expect(computeDefaultCreditUnits("home", 15, false)).toBe(2);
    expect(computeDefaultCreditUnits("hike", 30, false)).toBe(2);
    // RT-H10: minDurationMinutes strictly enforced even when half-credits disabled
    expect(computeDefaultCreditUnits("gym", 24, false, 25)).toBe(0);
    expect(computeDefaultCreditUnits("gym", 25, false, 25)).toBe(2);
  });

  it("checks category allowlist and pro-rata sick credit calculation", () => {
    expect(isCategoryAllowed(baseRules({ allowedCategories: ["gym", "hike"] }), "gym")).toBe(true);
    expect(isCategoryAllowed(baseRules({ allowedCategories: ["gym", "hike"] }), "home")).toBe(false);
    expect(isCategoryAllowed(baseRules({ allowedCategories: undefined }), "home")).toBe(true);

    expect(computeSickCreditsAllowance(3, 12, 52)).toBe(5);
    expect(computeSickCreditsAllowance(3, 0, 52)).toBe(0);
  });
});

describe("evaluateMemberWeek rules & freeze modes", () => {
  it("filters disallowed sources, disallowed categories, non-verified status, and min duration across ALL sources [RT-H10]", () => {
    const rules = baseRules({
      allowedSources: ["photo", "hevy"],
      allowedCategories: ["gym", "cardio"],
      minDurationMinutes: 30,
      makeUpWindowWeeks: 0,
      maxWorkoutsPerDay: 2,
    });

    const result = evaluateMemberWeek({
      rules,
      penaltyCents: 2000,
      memberTargetWorkouts: 3,
      weekIndex: 0,
      workouts: [
        makeWorkout({ id: "ok-photo", source: "photo", durationMinutes: 30, localDate: "2027-01-04" }),
        makeWorkout({ id: "short-photo", source: "photo", durationMinutes: 10, localDate: "2027-01-04" }),
        makeWorkout({ id: "bad-source", source: "strava", localDate: "2027-01-05" }),
        makeWorkout({ id: "bad-cat", source: "photo", workoutCategory: "home", localDate: "2027-01-06" }),
        makeWorkout({ id: "unverified", status: "disputed", localDate: "2027-01-07" }),
        makeWorkout({ id: "api-short", source: "hevy", durationMinutes: 29, localDate: "2027-01-08" }),
        makeWorkout({ id: "api-ok", source: "hevy", durationMinutes: 30, localDate: "2027-01-09" }),
      ],
      approvedFreezes: [],
    });

    expect(result.countedWorkoutIds).toEqual(["ok-photo", "api-ok"]);
    expect(result.completedUnits).toBe(4);
    expect(result.completedWorkouts).toBe(2);
    expect(result.missedUnits).toBe(2);
    expect(result.missedWorkouts).toBe(1);
    expect(result.immediatePenaltyCents).toBe(2000);
    expect(result.deferredMakeUpUnits).toBe(0);
  });

  it("protects 1v1 LIM disputed workouts when treatDisputedAsVerified is true [RT-K02]", () => {
    const rules = baseRules({ makeUpWindowWeeks: 0, minDurationMinutes: 20 });
    const result = evaluateMemberWeek({
      rules,
      penaltyCents: 2000,
      memberTargetWorkouts: 1,
      weekIndex: 0,
      workouts: [
        makeWorkout({ id: "vetoed", status: "disputed", durationMinutes: 45 }),
      ],
      approvedFreezes: [],
      treatDisputedAsVerified: true,
    });

    expect(result.countedWorkoutIds).toEqual(["vetoed"]);
    expect(result.missedUnits).toBe(0);
    expect(result.immediatePenaltyCents).toBe(0);
  });

  it("enforces maxWorkoutsPerDay (prioritizing full credit over half credit) and maxHalfCreditsPerWeek", () => {
    const rules = baseRules({
      maxWorkoutsPerDay: 1,
      allowHalfCreditWorkouts: true,
      maxHalfCreditsPerWeek: 1,
      makeUpWindowWeeks: 0,
    });

    const result = evaluateMemberWeek({
      rules,
      penaltyCents: 2000,
      memberTargetWorkouts: 3,
      weekIndex: 0,
      workouts: [
        // Same day: full credit (2) MUST beat earlier half credit (1)
        makeWorkout({
          id: "day1-half",
          localDate: "2027-01-04",
          creditUnits: 1,
          performedAt: new Date("2027-01-04T06:00:00Z"),
        }),
        makeWorkout({
          id: "day1-full",
          localDate: "2027-01-04",
          creditUnits: 2,
          performedAt: new Date("2027-01-04T18:00:00Z"),
        }),
        // Two different days with half credit -> only 1 counts due to maxHalfCreditsPerWeek = 1
        makeWorkout({ id: "day2-half", localDate: "2027-01-05", creditUnits: 1 }),
        makeWorkout({ id: "day3-half", localDate: "2027-01-06", creditUnits: 1 }),
      ],
      approvedFreezes: [],
    });

    expect(result.countedWorkoutIds).toEqual(["day1-full", "day2-half"]);
    expect(result.completedUnits).toBe(3); // 1.5 workouts
    expect(result.missedUnits).toBe(3); // 1.5 workouts missed
    expect(result.immediatePenaltyCents).toBe(computePenaltyForMissedUnits(2000, 3));
    expect(result.immediatePenaltyCents).toBe(3000);
  });

  it("handles flex reduce_target vs shift_week and zeroes target for vacation/sick freezes", () => {
    const reduced = evaluateMemberWeek({
      rules: baseRules({ cycleFlexMode: "reduce_target", makeUpWindowWeeks: 0 }),
      penaltyCents: 2000,
      memberTargetWorkouts: 3,
      weekIndex: 0,
      workouts: [makeWorkout({ id: "w1" }), makeWorkout({ id: "w2", localDate: "2027-01-05" })],
      approvedFreezes: [makeFreeze({ type: "flex", weekIndex: 0 })],
    });
    expect(reduced.flexApplied).toBe(true);
    expect(reduced.targetWorkouts).toBe(2);
    expect(reduced.missedUnits).toBe(0);
    expect(reduced.immediatePenaltyCents).toBe(0);

    const shifted = evaluateMemberWeek({
      rules: baseRules({ cycleFlexMode: "shift_week", makeUpWindowWeeks: 0 }),
      penaltyCents: 2000,
      memberTargetWorkouts: 3,
      weekIndex: 0,
      workouts: [makeWorkout({ id: "w1" })],
      approvedFreezes: [makeFreeze({ type: "flex", weekIndex: 0 })],
    });
    expect(shifted.flexApplied).toBe(true);
    expect(shifted.targetWorkouts).toBe(0);
    expect(shifted.surplusUnits).toBe(2);

    for (const fType of ["vacation", "sick_vote", "medical_hold", "sick_credit"] as const) {
      const frozen = evaluateMemberWeek({
        rules: baseRules({ makeUpWindowWeeks: 0 }),
        penaltyCents: 2000,
        memberTargetWorkouts: 4,
        weekIndex: 2,
        workouts: [],
        approvedFreezes: [makeFreeze({ type: fType, weekIndex: 1, durationWeeks: 2, status: "approved" })],
      });
      expect(frozen.freezeApplied).toBe(true);
      expect(frozen.targetWorkouts).toBe(0);
      expect(frozen.immediatePenaltyCents).toBe(0);
    }

    // Pending freezes do NOT apply
    const pending = evaluateMemberWeek({
      rules: baseRules({ makeUpWindowWeeks: 0 }),
      penaltyCents: 2000,
      memberTargetWorkouts: 2,
      weekIndex: 0,
      workouts: [],
      approvedFreezes: [makeFreeze({ type: "sick_vote", status: "pending" })],
    });
    expect(pending.freezeApplied).toBe(false);
    expect(pending.targetWorkouts).toBe(2);
  });

  it("defers missed units to make-up bank when makeUpWindowWeeks > 0", () => {
    const res = evaluateMemberWeek({
      rules: baseRules({ makeUpWindowWeeks: 2 }),
      penaltyCents: 2000,
      memberTargetWorkouts: 3,
      weekIndex: 0,
      workouts: [makeWorkout({ id: "w1" })],
      approvedFreezes: [],
    });
    expect(res.missedUnits).toBe(4);
    expect(res.deferredMakeUpUnits).toBe(4);
    expect(res.immediatePenaltyCents).toBe(0);
  });
});

describe("FIFO Make-Up Bank & final-week expiration", () => {
  it("resolves open credits FIFO, respects weekly surplus cap, and handles partial reductions", () => {
    const resolution = resolveMakeUpBankForWeek({
      openCredits: [
        makeCredit({ id: "older", sourceWeekIndex: 0, expiresAfterWeekIndex: 3, creditUnits: 2 }),
        makeCredit({ id: "newer", sourceWeekIndex: 1, expiresAfterWeekIndex: 4, creditUnits: 2 }),
      ],
      surplusUnits: 6, // higher than cap
      deferredMakeUpUnits: 0,
      currentWeekIndex: 2,
      lastWeekIndex: 10,
      maxExtraMakeUpPerWeek: 1, // max 2 units/week -> wait: let's test 3 units? 1.5 -> cap 2
      penaltyCents: 2000,
    });
    expect(resolution.madeUpUnits).toBe(2);
    expect(resolution.expiredUnits).toBe(0);
    expect(resolution.actions).toEqual([
      { id: "older", action: "mark_made_up", resolvedUnits: 2 },
    ]);

    const partial = resolveMakeUpBankForWeek({
      openCredits: [
        makeCredit({ id: "c1", sourceWeekIndex: 0, expiresAfterWeekIndex: 3, creditUnits: 4 }),
      ],
      surplusUnits: 2,
      deferredMakeUpUnits: 0,
      currentWeekIndex: 1,
      lastWeekIndex: 10,
      maxExtraMakeUpPerWeek: 2,
      penaltyCents: 2000,
    });
    expect(partial.actions).toEqual([
      { id: "c1", action: "reduce_open", remainingUnits: 2, resolvedUnits: 2 },
    ]);
  });

  it("expires overdue credits and charges final-week misses immediately without rolling over", () => {
    const finalWeek = resolveMakeUpBankForWeek({
      openCredits: [
        makeCredit({ id: "expiring-now", sourceWeekIndex: 1, expiresAfterWeekIndex: 5, creditUnits: 2 }),
        makeCredit({ id: "still-open-on-end", sourceWeekIndex: 2, expiresAfterWeekIndex: 9, creditUnits: 1 }),
      ],
      surplusUnits: 0,
      deferredMakeUpUnits: 2,
      currentWeekIndex: 3,
      lastWeekIndex: 3,
      maxExtraMakeUpPerWeek: 2,
      penaltyCents: 2000,
    });

    expect(finalWeek.expiredUnits).toBe(3);
    expect(finalWeek.expiredPenaltyCents).toBe(3000);
    expect(finalWeek.finalWeekImmediateUnits).toBe(2);
    expect(finalWeek.finalWeekImmediatePenaltyCents).toBe(2000);
    expect(finalWeek.newOpenSlotUnits).toBe(0);
    expect(finalWeek.actions).toEqual([
      { id: "expiring-now", action: "mark_expired", resolvedUnits: 2 },
      { id: "still-open-on-end", action: "mark_expired", resolvedUnits: 1 },
    ]);

    const reconciled = reconcileWeekWithMakeUps({
      rules: baseRules({ makeUpWindowWeeks: 2 }),
      penaltyCents: 2000,
      memberTargetWorkouts: 2,
      weekIndex: 3,
      lastWeekIndex: 3,
      workouts: [makeWorkout({ id: "w1", localDate: "2027-01-25" })],
      approvedFreezes: [],
      openCredits: [
        makeCredit({ id: "old", sourceWeekIndex: 1, expiresAfterWeekIndex: 3, creditUnits: 2 }),
      ],
    });
    expect(reconciled.totalPenaltyToBookCents).toBe(4000); // 2000 expired + 2000 final-week immediate
  });
});

describe("Timezone-safe week finalization window [H-02]", () => {
  it("waits for UTC-12 (12h) + allowLateGraceProofHours after weekEnd exclusive", () => {
    const startDate = "2027-01-04"; // week 0: 2027-01-04 .. 2027-01-10, exclusive end: 2027-01-11T00:00:00Z
    expect(getWeekBounds(startDate, 0).endDate).toBe("2027-01-10");
    expect(addDaysToIsoDate(startDate, 7)).toBe("2027-01-11");
    expect(getWeekIndexForDate(startDate, "2027-01-11")).toBe(1);
    expect(getCurrentWeekIndex(startDate, new Date("2027-01-11T00:00:00Z"))).toBe(1);

    const readyAt = getWeekFinalizationReadyAt(startDate, 0, 12);
    // 2027-01-11T00:00:00Z + 12h (UTC-12) + 12h (late grace) = 2027-01-12T00:00:00Z
    expect(readyAt.toISOString()).toBe("2027-01-12T00:00:00.000Z");

    expect(isWeekReadyToFinalize(startDate, 0, 12, new Date("2027-01-11T23:59:59.999Z"))).toBe(false);
    expect(isWeekReadyToFinalize(startDate, 0, 12, new Date("2027-01-12T00:00:00.000Z"))).toBe(true);

    // Late grace window spans [endMsExclusive, readyAt]
    expect(isWithinLateGraceWindow(startDate, 0, 12, new Date("2027-01-10T23:59:59.999Z"))).toBe(false);
    expect(isWithinLateGraceWindow(startDate, 0, 12, new Date("2027-01-11T00:00:00.000Z"))).toBe(true);
    expect(isWithinLateGraceWindow(startDate, 0, 12, new Date("2027-01-12T00:00:00.000Z"))).toBe(true);
    expect(isWithinLateGraceWindow(startDate, 0, 12, new Date("2027-01-12T00:00:01.000Z"))).toBe(false);
    expect(isWithinLateGraceWindow(startDate, -1, 12, new Date("2027-01-11T06:00:00.000Z"))).toBe(false);
  });
});
