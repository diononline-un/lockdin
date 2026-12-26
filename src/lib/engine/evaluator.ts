import type {
  CheckInSource,
  FreezeRequest,
  MakeUpCredit,
  PactRules,
  Workout,
} from "../../db/schema";
import { isCategoryAllowed } from "../presets";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
/** Worst-case western timezone offset (UTC-12, Baker Island) so local weeks always close first. */
const WORST_CASE_WESTERN_TZ_HOURS = 12;

export function parseIsoDateUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function formatIsoDateUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  return formatIsoDateUtc(parseIsoDateUtcMs(isoDate) + days * DAY_MS);
}

/**
 * Computes integer-cent penalty for missed half-units (2 units = 1 full workout penalty).
 */
export function computePenaltyForMissedUnits(penaltyCents: number, missedUnits: number): number {
  const safePenalty = Math.max(0, Math.trunc(penaltyCents));
  const safeUnits = Math.max(0, Math.trunc(missedUnits));
  return Math.round((safePenalty * safeUnits) / 2);
}

export interface WeekBounds {
  weekIndex: number;
  startDate: string;
  endDate: string;
  startMs: number;
  endMsExclusive: number;
}

export function getWeekBounds(startDate: string, weekIndex: number): WeekBounds {
  const baseMs = parseIsoDateUtcMs(startDate);
  const startMs = baseMs + weekIndex * WEEK_MS;
  const endMsExclusive = startMs + WEEK_MS;
  return {
    weekIndex,
    startDate: formatIsoDateUtc(startMs),
    endDate: formatIsoDateUtc(endMsExclusive - DAY_MS),
    startMs,
    endMsExclusive,
  };
}

export function getWeekIndexForDate(startDate: string, localDate: string): number {
  const startMs = parseIsoDateUtcMs(startDate);
  const localMs = parseIsoDateUtcMs(localDate);
  return Math.floor((localMs - startMs) / WEEK_MS);
}

export function getCurrentWeekIndex(startDate: string, now = new Date()): number {
  const startMs = parseIsoDateUtcMs(startDate);
  const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((todayUtcMs - startMs) / WEEK_MS);
}

/**
 * CRITICAL [H-02]: Returns the earliest UTC timestamp when `weekIndex` may safely be finalized.
 * Waits for `weekEnd + 1 day` + 12h (UTC-12 worst-case timezone) + `lateGraceHours`
 * so late-grace proofs and western timezones are never penalized prematurely.
 */
export function getWeekFinalizationReadyAt(
  startDate: string,
  weekIndex: number,
  lateGraceHours: number
): Date {
  const bounds = getWeekBounds(startDate, weekIndex);
  const safeGraceHours = Math.max(0, Math.trunc(lateGraceHours));
  return new Date(
    bounds.endMsExclusive + (WORST_CASE_WESTERN_TZ_HOURS + safeGraceHours) * HOUR_MS
  );
}

export function isWeekReadyToFinalize(
  startDate: string,
  weekIndex: number,
  lateGraceHours: number,
  now = new Date()
): boolean {
  return now.getTime() >= getWeekFinalizationReadyAt(startDate, weekIndex, lateGraceHours).getTime();
}

export function isWithinLateGraceWindow(
  startDate: string,
  prevWeekIndex: number,
  graceHours: number,
  now = new Date()
): boolean {
  if (prevWeekIndex < 0) return false;
  const bounds = getWeekBounds(startDate, prevWeekIndex);
  const cutoff = getWeekFinalizationReadyAt(startDate, prevWeekIndex, graceHours).getTime();
  const nowMs = now.getTime();
  return nowMs >= bounds.endMsExclusive && nowMs <= cutoff;
}

export interface EvaluatedWeekResult {
  weekIndex: number;
  targetWorkouts: number;
  effectiveTargetUnits: number;
  completedWorkouts: number;
  completedUnits: number;
  missedWorkouts: number;
  missedUnits: number;
  surplusUnits: number;
  immediatePenaltyCents: number;
  deferredMakeUpUnits: number;
  freezeApplied: boolean;
  flexApplied: boolean;
  countedWorkoutIds: string[];
}

export function evaluateMemberWeek(params: {
  rules: PactRules;
  penaltyCents: number;
  memberTargetWorkouts: number;
  weekIndex: number;
  workouts: Array<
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
  >;
  approvedFreezes: Array<
    Pick<FreezeRequest, "type" | "weekIndex" | "durationWeeks" | "status">
  >;
  /** Protects 1v1 LIM members from unilateral opponent veto penalties (RT-K02). */
  treatDisputedAsVerified?: boolean;
}): EvaluatedWeekResult {
  const { rules, penaltyCents, weekIndex } = params;
  const baseTarget = Math.max(1, Math.trunc(params.memberTargetWorkouts));

  const coveringFreezes = params.approvedFreezes.filter(
    (f) =>
      f.status === "approved" &&
      f.weekIndex <= weekIndex &&
      weekIndex < f.weekIndex + f.durationWeeks
  );

  let freezeApplied = false;
  let flexApplied = false;
  let effectiveTargetWorkouts = baseTarget;

  for (const freeze of coveringFreezes) {
    if (
      freeze.type === "vacation" ||
      freeze.type === "sick_vote" ||
      freeze.type === "medical_hold" ||
      freeze.type === "sick_credit"
    ) {
      freezeApplied = true;
      effectiveTargetWorkouts = 0;
    } else if (freeze.type === "flex") {
      flexApplied = true;
      if (rules.cycleFlexMode === "shift_week") {
        effectiveTargetWorkouts = 0;
      } else {
        effectiveTargetWorkouts = Math.max(0, effectiveTargetWorkouts - 1);
      }
    }
  }

  const effectiveTargetUnits = effectiveTargetWorkouts * 2;
  const allowedSourceSet = new Set<CheckInSource>(rules.allowedSources);

  // Filter qualifying verified (or 1v1-LIM protected disputed) workouts in deterministic order.
  const candidates = params.workouts
    .filter((w) => {
      const qualifiesStatus =
        w.status === "verified" ||
        (params.treatDisputedAsVerified === true && w.status === "disputed");
      if (!qualifiesStatus) return false;
      if (!allowedSourceSet.has(w.source)) return false;
      if (!isCategoryAllowed(rules, w.workoutCategory)) return false;
      if (w.creditUnits <= 0) return false;
      if (w.durationMinutes < rules.minDurationMinutes) {
        return false;
      }
      if (!rules.allowHalfCreditWorkouts && w.creditUnits < 2) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.localDate !== b.localDate) return a.localDate.localeCompare(b.localDate);
      if (b.creditUnits !== a.creditUnits) return b.creditUnits - a.creditUnits;
      return a.performedAt.getTime() - b.performedAt.getTime();
    });

  const maxPerDay = Math.max(1, rules.maxWorkoutsPerDay);
  const maxHalfPerWeek = rules.allowHalfCreditWorkouts
    ? Math.max(0, rules.maxHalfCreditsPerWeek)
    : 0;

  const perDayCount = new Map<string, number>();
  let halfCreditCount = 0;
  let completedUnits = 0;
  const countedWorkoutIds: string[] = [];

  for (const w of candidates) {
    const dayCount = perDayCount.get(w.localDate) ?? 0;
    if (dayCount >= maxPerDay) continue;

    if (w.creditUnits === 1) {
      if (halfCreditCount >= maxHalfPerWeek) continue;
      halfCreditCount++;
    }

    perDayCount.set(w.localDate, dayCount + 1);
    completedUnits += w.creditUnits;
    countedWorkoutIds.push(w.id);
  }

  const completedWorkouts = Math.floor(completedUnits / 2);
  const missedUnits = Math.max(0, effectiveTargetUnits - completedUnits);
  const missedWorkouts = Math.ceil(missedUnits / 2);
  const surplusUnits = Math.max(0, completedUnits - effectiveTargetUnits);

  const canDeferToMakeUp = rules.makeUpWindowWeeks > 0 && missedUnits > 0;
  const deferredMakeUpUnits = canDeferToMakeUp ? missedUnits : 0;
  const immediatePenaltyCents = canDeferToMakeUp
    ? 0
    : computePenaltyForMissedUnits(penaltyCents, missedUnits);

  return {
    weekIndex,
    targetWorkouts: effectiveTargetWorkouts,
    effectiveTargetUnits,
    completedWorkouts,
    completedUnits,
    missedWorkouts,
    missedUnits,
    surplusUnits,
    immediatePenaltyCents,
    deferredMakeUpUnits,
    freezeApplied,
    flexApplied,
    countedWorkoutIds,
  };
}

export interface MakeUpUpdateAction {
  id: string;
  action: "mark_made_up" | "mark_expired" | "reduce_open";
  remainingUnits?: number;
  resolvedUnits: number;
}

export interface MakeUpBankResolution {
  actions: MakeUpUpdateAction[];
  madeUpUnits: number;
  expiredUnits: number;
  expiredPenaltyCents: number;
  /** Newly missed units in the final week that cannot defer and must book on weeklyEvaluations.penaltyCents. */
  finalWeekImmediateUnits: number;
  finalWeekImmediatePenaltyCents: number;
  remainingSurplusUnits: number;
  newOpenSlotUnits: number;
}

/**
 * Resolves FIFO Make-Up Bank credits for a finalized week:
 * - Applies surplus units (capped at `maxExtraMakeUpPerWeek * 2`) oldest-first.
 * - Expires overdue slots AND forces expiration at pact end (including the final week).
 */
export function resolveMakeUpBankForWeek(params: {
  openCredits: Array<
    Pick<
      MakeUpCredit,
      "id" | "sourceWeekIndex" | "expiresAfterWeekIndex" | "creditUnits" | "status" | "createdAt"
    >
  >;
  surplusUnits: number;
  deferredMakeUpUnits: number;
  currentWeekIndex: number;
  lastWeekIndex: number;
  maxExtraMakeUpPerWeek: number;
  penaltyCents: number;
}): MakeUpBankResolution {
  const {
    currentWeekIndex,
    lastWeekIndex,
    penaltyCents,
  } = params;
  const isFinalWeek = currentWeekIndex >= lastWeekIndex;

  let budgetUnits = Math.min(
    Math.max(0, Math.trunc(params.surplusUnits)),
    Math.max(0, Math.trunc(params.maxExtraMakeUpPerWeek)) * 2
  );

  const sortedOpen = params.openCredits
    .filter((c) => c.status === "open" && c.creditUnits > 0)
    .sort((a, b) => {
      if (a.sourceWeekIndex !== b.sourceWeekIndex) {
        return a.sourceWeekIndex - b.sourceWeekIndex;
      }
      return a.createdAt.getTime() - b.createdAt.getTime();
    });

  const actions: MakeUpUpdateAction[] = [];
  let madeUpUnits = 0;
  let expiredUnits = 0;

  for (const credit of sortedOpen) {
    let remaining = credit.creditUnits;

    // Only apply surplus if this credit has not already expired prior to this week.
    if (budgetUnits > 0 && credit.expiresAfterWeekIndex >= currentWeekIndex) {
      const applied = Math.min(budgetUnits, remaining);
      budgetUnits -= applied;
      remaining -= applied;
      madeUpUnits += applied;

      if (remaining === 0) {
        actions.push({
          id: credit.id,
          action: "mark_made_up",
          resolvedUnits: applied,
        });
        continue;
      }

      if (credit.expiresAfterWeekIndex <= currentWeekIndex || isFinalWeek) {
        expiredUnits += remaining;
        actions.push({
          id: credit.id,
          action: "mark_expired",
          resolvedUnits: remaining,
        });
      } else {
        actions.push({
          id: credit.id,
          action: "reduce_open",
          remainingUnits: remaining,
          resolvedUnits: applied,
        });
      }
      continue;
    }

    if (credit.expiresAfterWeekIndex <= currentWeekIndex || isFinalWeek) {
      expiredUnits += remaining;
      actions.push({
        id: credit.id,
        action: "mark_expired",
        resolvedUnits: remaining,
      });
    }
  }

  // On the final week, newly missed units cannot roll over — charge immediately on weeklyEvaluations.
  let newOpenSlotUnits = params.deferredMakeUpUnits;
  let finalWeekImmediateUnits = 0;
  if (isFinalWeek && newOpenSlotUnits > 0) {
    finalWeekImmediateUnits = newOpenSlotUnits;
    newOpenSlotUnits = 0;
  }

  return {
    actions,
    madeUpUnits,
    expiredUnits,
    expiredPenaltyCents: computePenaltyForMissedUnits(penaltyCents, expiredUnits),
    finalWeekImmediateUnits,
    finalWeekImmediatePenaltyCents: computePenaltyForMissedUnits(
      penaltyCents,
      finalWeekImmediateUnits
    ),
    remainingSurplusUnits: budgetUnits,
    newOpenSlotUnits,
  };
}

export interface ReconciledWeekResult {
  evaluation: EvaluatedWeekResult;
  makeUp: MakeUpBankResolution;
  totalPenaltyToBookCents: number;
}

export function reconcileWeekWithMakeUps(params: {
  rules: PactRules;
  penaltyCents: number;
  memberTargetWorkouts: number;
  weekIndex: number;
  lastWeekIndex: number;
  workouts: Parameters<typeof evaluateMemberWeek>[0]["workouts"];
  approvedFreezes: Parameters<typeof evaluateMemberWeek>[0]["approvedFreezes"];
  openCredits: Parameters<typeof resolveMakeUpBankForWeek>[0]["openCredits"];
  treatDisputedAsVerified?: boolean;
}): ReconciledWeekResult {
  const evaluation = evaluateMemberWeek({
    rules: params.rules,
    penaltyCents: params.penaltyCents,
    memberTargetWorkouts: params.memberTargetWorkouts,
    weekIndex: params.weekIndex,
    workouts: params.workouts,
    approvedFreezes: params.approvedFreezes,
    treatDisputedAsVerified: params.treatDisputedAsVerified,
  });

  const makeUp = resolveMakeUpBankForWeek({
    openCredits: params.openCredits,
    surplusUnits: evaluation.surplusUnits,
    deferredMakeUpUnits: evaluation.deferredMakeUpUnits,
    currentWeekIndex: params.weekIndex,
    lastWeekIndex: params.lastWeekIndex,
    maxExtraMakeUpPerWeek: params.rules.maxExtraMakeUpPerWeek,
    penaltyCents: params.penaltyCents,
  });

  return {
    evaluation,
    makeUp,
    totalPenaltyToBookCents:
      evaluation.immediatePenaltyCents +
      makeUp.finalWeekImmediatePenaltyCents +
      makeUp.expiredPenaltyCents,
  };
}
