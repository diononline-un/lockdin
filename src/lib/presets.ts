import { z } from "zod";
import { getConfig } from "./config";
import type {
  CheckInSource,
  PactRules,
  PayoutRule,
  PresetId,
  WorkoutCategory,
} from "../db/schema";

export const checkInSourceSchema = z.enum([
  "photo",
  "hevy",
  "strava",
  "ios_shortcut",
  "manual",
]);

export const workoutCategorySchema = z.enum([
  "gym",
  "cardio",
  "pilates",
  "yoga",
  "hike",
  "climb",
  "racket",
  "swim",
  "dance",
  "home",
]);

export const payoutRuleSchema = z.enum([
  "low_miss_split",
  "tie_breaker_workouts",
  "group_pot",
  "charity",
]);

export const stakeModeSchema = z.enum(["ez_mode", "locked_in_mode"]);

export const presetIdSchema = z.enum([
  "lockdin_fr",
  "standard_pact",
  "crew_pot",
  "sprint_90",
  "custom",
]);

export const ALL_SOURCES: CheckInSource[] = [
  "photo",
  "hevy",
  "strava",
  "ios_shortcut",
  "manual",
];

export const ALL_WORKOUT_CATEGORIES: WorkoutCategory[] = [
  "gym",
  "cardio",
  "pilates",
  "yoga",
  "hike",
  "climb",
  "racket",
  "swim",
  "dance",
  "home",
];

/**
 * Validates pact rules with strict legal and financial bounds:
 * - `maxMonthlyPenaltyCents`: integer cents bounded to €10 (1000) .. €1000 (100000), default €200 (20000)
 * - `gracePeriodHours`: 168h (7 days) .. 336h (14 days), default 168h
 * - `dropOffFeeCents`: strictly 0 (void § 309 Nr. 5/6 BGB drop-off penalties are banned)
 * - `platformFeePct`: ALWAYS overwritten server-side from `getConfig().platformLimFeePct`
 * - `teamLeaderboardOptInDefault`: defaults to `false` (unanimous member opt-in required)
 */
export const pactRulesSchema: z.ZodType<PactRules, z.ZodTypeDef, unknown> = z
  .object({
    allowedSources: z.array(checkInSourceSchema).min(1),
    allowedCategories: z.array(workoutCategorySchema).min(1).optional(),
    requirePhotoWithApiSync: z.boolean(),
    requireDay1MirrorPhoto: z.boolean(),
    enableMonthlyMirrorCheckpoints: z.boolean(),
    minDurationMinutes: z.number().int().min(0).max(240),
    maxWorkoutsPerDay: z.number().int().min(1).max(3),
    peerVetoWindowHours: z.number().int().min(0).max(168),
    peerVetoThresholdPct: z.number().int().min(1).max(100),
    manualRequiresApproval: z.boolean(),
    annualFreezeAllowance: z.number().int().min(0).max(12),
    allowSickVote: z.boolean(),
    sickVoteThresholdPct: z.number().int().min(1).max(100),
    gracePeriodHours: z.number().int().min(168).max(336).default(168),
    limBillingCadence: z.literal("monthly").default("monthly"),
    charityName: z.string().max(120).optional(),
    platformFeePct: z
      .unknown()
      .optional()
      .transform(() => getConfig().platformLimFeePct),
    dropOffFeeCents: z.literal(0).default(0),
    maxMonthlyPenaltyCents: z.number().int().min(1000).max(100000).default(20000),
    allowIndividualTargets: z.boolean().default(true),
    minWorkoutsPerWeek: z.number().int().min(1).max(7).default(2),
    maxWorkoutsPerWeek: z.number().int().min(1).max(7).default(6),
    makeUpWindowWeeks: z.number().int().min(0).max(8).default(2),
    maxExtraMakeUpPerWeek: z.number().int().min(0).max(4).default(2),
    allowHalfCreditWorkouts: z.boolean().default(true),
    maxHalfCreditsPerWeek: z.number().int().min(0).max(4).default(1),
    sickDaysPerYear: z.number().int().min(0).max(30).default(12),
    allowCycleRecoveryFlex: z.boolean().default(true),
    monthlyFlexCredits: z.number().int().min(0).max(2).default(1),
    cycleFlexMode: z.enum(["reduce_target", "shift_week"]).default("reduce_target"),
    dedupWindowMinutes: z.number().int().min(0).max(180).default(30),
    allowLateGraceProofHours: z.number().int().min(0).max(48).default(12),
    teamLeaderboardOptInDefault: z.boolean().default(false),
  })
  .refine((r) => r.maxWorkoutsPerWeek >= r.minWorkoutsPerWeek, {
    message: "maxWorkoutsPerWeek must be greater than or equal to minWorkoutsPerWeek",
    path: ["maxWorkoutsPerWeek"],
  });

export interface PactPreset {
  id: PresetId;
  code: string;
  intensity: 1 | 2 | 3 | 4;
  label: { en: string; de: string };
  tagline: { en: string; de: string };
  description: { en: string; de: string };
  defaults: {
    durationWeeks: number;
    workoutsPerWeek: number;
    penaltyCents: number;
    payoutRule: PayoutRule;
    rules: PactRules;
  };
}

export const WORKOUT_CATEGORIES: Array<{
  id: WorkoutCategory;
  label: { en: string; de: string };
  ruleHint: { en: string; de: string };
  proofHint?: { en: string; de: string };
}> = [
  {
    id: "gym",
    label: { en: "Gym / Strength", de: "Gym / Kraft" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "cardio",
    label: { en: "Cardio / Run / Ride / HIIT", de: "Cardio / Laufen / Rad / HIIT" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "pilates",
    label: { en: "Pilates (Studio / Mat)", de: "Pilates (Studio / Matte)" },
    ruleHint: { en: "≥45m = 1.0 · ≥20m = 0.5", de: "≥45m = 1.0 · ≥20m = 0.5" },
    proofHint: {
      en: "Studio/Reformer class photo counts 1.0; short home mat flows count 0.5.",
      de: "Studio-/Reformer-Foto zählt 1.0; kurzes Home-Mattentraining zählt 0.5.",
    },
  },
  {
    id: "yoga",
    label: { en: "Yoga / Mobility", de: "Yoga / Mobility" },
    ruleHint: { en: "≥45m = 1.0 · ≥20m = 0.5", de: "≥45m = 1.0 · ≥20m = 0.5" },
  },
  {
    id: "hike",
    label: { en: "Hike / Trail", de: "Wandern / Trail" },
    ruleHint: { en: "≥120m = 1.0 · ≥60m = 0.5", de: "≥120m = 1.0 · ≥60m = 0.5" },
    proofHint: {
      en: "AllTrails has no public API — upload a route screenshot, summit photo, or sync via Strava.",
      de: "AllTrails hat keine öffentliche API — lade einen Tour-Screenshot/Gipfelfoto hoch oder synce über Strava.",
    },
  },
  {
    id: "climb",
    label: { en: "Bouldering / Climbing", de: "Bouldern / Klettern" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "racket",
    label: { en: "Padel / Tennis / Squash", de: "Padel / Tennis / Squash" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "swim",
    label: { en: "Swimming", de: "Schwimmen" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "dance",
    label: { en: "Dance / Boxing / Team Sport", de: "Tanzen / Boxen / Teamsport" },
    ruleHint: { en: "≥45m = 1.0 · ≥25m = 0.5", de: "≥45m = 1.0 · ≥25m = 0.5" },
  },
  {
    id: "home",
    label: { en: "Home Workout", de: "Home-Workout" },
    ruleHint: { en: "≥25m = 0.5 (max 0.5)", de: "≥25m = 0.5 (max. 0.5)" },
  },
];

export function isCategoryAllowed(rules: PactRules, category: WorkoutCategory): boolean {
  if (!rules.allowedCategories || rules.allowedCategories.length === 0) return true;
  return rules.allowedCategories.includes(category);
}

/**
 * Statutory § 312j Abs. 3 BGB order button labels approved for paid checkouts (RT-M01).
 */
export const APPROVED_PAID_CTA_LABELS = [
  "Zahlungspflichtig bestellen",
  "Zahlungspflichtig abschließen",
  "Order with obligation to pay",
] as const;

export function isApprovedPaidCtaLabel(label: string): boolean {
  const normalized = label.trim();
  return (APPROVED_PAID_CTA_LABELS as readonly string[]).includes(normalized);
}

/**
 * Computes workout credit in integer half-units (2 = 1.0 full workout, 1 = 0.5 credit, 0 = none).
 */
export function computeDefaultCreditUnits(
  category: WorkoutCategory,
  durationMinutes: number,
  allowHalfCreditWorkouts: boolean,
  minDurationMinutes = 0
): 0 | 1 | 2 {
  if (durationMinutes <= 0) {
    return 0;
  }
  if (minDurationMinutes > 0 && durationMinutes < minDurationMinutes) {
    return 0;
  }
  if (!allowHalfCreditWorkouts) {
    return 2;
  }
  if (category === "home") {
    return durationMinutes >= 25 ? 1 : 0;
  }
  if (category === "hike") {
    return durationMinutes >= 120 ? 2 : durationMinutes >= 60 ? 1 : 0;
  }
  if (category === "pilates" || category === "yoga") {
    return durationMinutes >= 45 ? 2 : durationMinutes >= 20 ? 1 : 0;
  }
  return durationMinutes >= 45 ? 2 : durationMinutes >= 25 ? 1 : 0;
}

export function computeSickCreditsAllowance(
  targetWorkoutsPerWeek: number,
  sickDaysPerYear: number,
  durationWeeks: number
): number {
  if (sickDaysPerYear <= 0 || durationWeeks <= 0 || targetWorkoutsPerWeek <= 0) {
    return 0;
  }
  const scaledDays = (sickDaysPerYear * durationWeeks) / 52;
  return Math.max(1, Math.round((scaledDays / 7) * targetWorkoutsPerWeek));
}

export function stampServerPactRules(rules: PactRules): PactRules {
  return {
    ...rules,
    platformFeePct: getConfig().platformLimFeePct,
    dropOffFeeCents: 0,
  };
}

export const PACT_PRESETS: PactPreset[] = [
  {
    id: "lockdin_fr",
    code: "LOCKDIN FR",
    intensity: 4,
    label: { en: "LOCKDIN FR", de: "LOCKDIN FR" },
    tagline: { en: "Zero excuses. 52 weeks.", de: "Keine Ausreden. 52 Wochen." },
    description: {
      en: "The hardcore contract: 3x/week (or higher self-level), €20 miss penalty (+10% LIM fee, €200/mo cap), 7-day grace window, zero freezes, photo required even with Hevy/Strava, Day-1 mirror capsule + monthly checkpoints.",
      de: "Der Hardcore-Vertrag: 3x/Woche (oder höheres Ziel), 20 € Strafe (+10 % LIM-Fee, 200 €/Monat Cap), 7-Tage-Nachfrist, 0 Freezes, Pflichtfoto selbst bei Hevy/Strava, Tag-1-Spiegelfoto + Monats-Checkpoints.",
    },
    defaults: {
      durationWeeks: 52,
      workoutsPerWeek: 3,
      penaltyCents: 2000,
      payoutRule: "low_miss_split",
      rules: {
        allowedSources: ["photo", "hevy", "strava", "ios_shortcut"],
        allowedCategories: ["gym", "cardio", "pilates", "swim", "climb", "racket"],
        requirePhotoWithApiSync: true,
        requireDay1MirrorPhoto: true,
        enableMonthlyMirrorCheckpoints: true,
        minDurationMinutes: 25,
        maxWorkoutsPerDay: 1,
        peerVetoWindowHours: 48,
        peerVetoThresholdPct: 50,
        manualRequiresApproval: true,
        annualFreezeAllowance: 0,
        allowSickVote: false,
        sickVoteThresholdPct: 50,
        gracePeriodHours: 168,
        limBillingCadence: "monthly",
        platformFeePct: 10,
        dropOffFeeCents: 0,
        maxMonthlyPenaltyCents: 20000,
        allowIndividualTargets: true,
        minWorkoutsPerWeek: 3,
        maxWorkoutsPerWeek: 7,
        makeUpWindowWeeks: 0,
        maxExtraMakeUpPerWeek: 0,
        allowHalfCreditWorkouts: false,
        maxHalfCreditsPerWeek: 0,
        sickDaysPerYear: 0,
        allowCycleRecoveryFlex: true,
        monthlyFlexCredits: 1,
        cycleFlexMode: "shift_week",
        dedupWindowMinutes: 30,
        allowLateGraceProofHours: 12,
        teamLeaderboardOptInDefault: false,
      },
    },
  },
  {
    id: "standard_pact",
    code: "STANDARD",
    intensity: 3,
    label: { en: "Standard Pact", de: "Standard-Pact" },
    tagline: { en: "Strict but human.", de: "Streng, aber menschlich." },
    description: {
      en: "52 weeks, 2–6x/wk individual targets, €20 penalty (€200/mo cap), 7-day grace window, +2W make-up bank, ~12 sick days/yr pro-rata, 0.5/1.0 credits (home/hike), 2 vacation freezes, private monthly FLEX credit.",
      de: "52 Wochen, 2–6x/Wk individuell, 20 € Strafe (200 €/Monat Cap), 7-Tage-Nachfrist, +2W Nachhol-Konto, ~12 Krankentage/Jahr, 0,5/1,0-Credits (Home/Wanderung), 2 Urlaubs-Freezes, privates Monats-FLEX.",
    },
    defaults: {
      durationWeeks: 52,
      workoutsPerWeek: 3,
      penaltyCents: 2000,
      payoutRule: "low_miss_split",
      rules: {
        allowedSources: ALL_SOURCES,
        allowedCategories: ALL_WORKOUT_CATEGORIES,
        requirePhotoWithApiSync: false,
        requireDay1MirrorPhoto: false,
        enableMonthlyMirrorCheckpoints: true,
        minDurationMinutes: 20,
        maxWorkoutsPerDay: 1,
        peerVetoWindowHours: 48,
        peerVetoThresholdPct: 50,
        manualRequiresApproval: true,
        annualFreezeAllowance: 2,
        allowSickVote: true,
        sickVoteThresholdPct: 50,
        gracePeriodHours: 168,
        limBillingCadence: "monthly",
        platformFeePct: 10,
        dropOffFeeCents: 0,
        maxMonthlyPenaltyCents: 20000,
        allowIndividualTargets: true,
        minWorkoutsPerWeek: 2,
        maxWorkoutsPerWeek: 6,
        makeUpWindowWeeks: 2,
        maxExtraMakeUpPerWeek: 2,
        allowHalfCreditWorkouts: true,
        maxHalfCreditsPerWeek: 1,
        sickDaysPerYear: 12,
        allowCycleRecoveryFlex: true,
        monthlyFlexCredits: 1,
        cycleFlexMode: "reduce_target",
        dedupWindowMinutes: 30,
        allowLateGraceProofHours: 12,
        teamLeaderboardOptInDefault: false,
      },
    },
  },
  {
    id: "crew_pot",
    code: "CREW POT",
    intensity: 2,
    label: { en: "Crew Pot", de: "Gruppenkasse" },
    tagline: { en: "Misses fund the trip.", de: "Fehltermine zahlen den Trip." },
    description: {
      en: "Built for 3–8 friends. 26 weeks, individual targets, €15/miss (€150/mo cap), +2W make-up bank, 0.5/1.0 credits. Penalties build a shared dinner or trip fund.",
      de: "Für 3–8 Freunde. 26 Wochen, individuelle Ziele, 15 €/Miss (150 €/Monat Cap), +2W Nachhol-Konto, 0,5/1,0-Credits. Alle Strafen gehen in die gemeinsame Gruppenkasse.",
    },
    defaults: {
      durationWeeks: 26,
      workoutsPerWeek: 3,
      penaltyCents: 1500,
      payoutRule: "group_pot",
      rules: {
        allowedSources: ALL_SOURCES,
        allowedCategories: ALL_WORKOUT_CATEGORIES,
        requirePhotoWithApiSync: false,
        requireDay1MirrorPhoto: false,
        enableMonthlyMirrorCheckpoints: true,
        minDurationMinutes: 20,
        maxWorkoutsPerDay: 1,
        peerVetoWindowHours: 48,
        peerVetoThresholdPct: 50,
        manualRequiresApproval: false,
        annualFreezeAllowance: 2,
        allowSickVote: true,
        sickVoteThresholdPct: 50,
        gracePeriodHours: 168,
        limBillingCadence: "monthly",
        platformFeePct: 10,
        dropOffFeeCents: 0,
        maxMonthlyPenaltyCents: 15000,
        allowIndividualTargets: true,
        minWorkoutsPerWeek: 2,
        maxWorkoutsPerWeek: 6,
        makeUpWindowWeeks: 2,
        maxExtraMakeUpPerWeek: 2,
        allowHalfCreditWorkouts: true,
        maxHalfCreditsPerWeek: 2,
        sickDaysPerYear: 12,
        allowCycleRecoveryFlex: true,
        monthlyFlexCredits: 1,
        cycleFlexMode: "reduce_target",
        dedupWindowMinutes: 30,
        allowLateGraceProofHours: 12,
        teamLeaderboardOptInDefault: false,
      },
    },
  },
  {
    id: "sprint_90",
    code: "90-DAY SPRINT",
    intensity: 2,
    label: { en: "90-Day Sprint", de: "90-Tage-Sprint" },
    tagline: { en: "13 weeks to build the habit.", de: "13 Wochen für die Routine." },
    description: {
      en: "Starter pact: 13 weeks, €10 penalty (€120/mo cap), +2W make-up window, 1 freeze week, 0.5/1.0 credits, and 3 monthly mirror checkpoints.",
      de: "Einsteiger-Pact: 13 Wochen, 10 € Strafe (120 €/Monat Cap), +2W Nachhol-Konto, 1 Freeze-Woche, 0,5/1,0-Credits und 3 monatliche Spiegel-Checkpoints.",
    },
    defaults: {
      durationWeeks: 13,
      workoutsPerWeek: 3,
      penaltyCents: 1000,
      payoutRule: "low_miss_split",
      rules: {
        allowedSources: ALL_SOURCES,
        allowedCategories: ALL_WORKOUT_CATEGORIES,
        requirePhotoWithApiSync: false,
        requireDay1MirrorPhoto: false,
        enableMonthlyMirrorCheckpoints: true,
        minDurationMinutes: 20,
        maxWorkoutsPerDay: 1,
        peerVetoWindowHours: 24,
        peerVetoThresholdPct: 50,
        manualRequiresApproval: false,
        annualFreezeAllowance: 1,
        allowSickVote: true,
        sickVoteThresholdPct: 50,
        gracePeriodHours: 168,
        limBillingCadence: "monthly",
        platformFeePct: 10,
        dropOffFeeCents: 0,
        maxMonthlyPenaltyCents: 12000,
        allowIndividualTargets: true,
        minWorkoutsPerWeek: 2,
        maxWorkoutsPerWeek: 6,
        makeUpWindowWeeks: 2,
        maxExtraMakeUpPerWeek: 2,
        allowHalfCreditWorkouts: true,
        maxHalfCreditsPerWeek: 1,
        sickDaysPerYear: 12,
        allowCycleRecoveryFlex: true,
        monthlyFlexCredits: 1,
        cycleFlexMode: "reduce_target",
        dedupWindowMinutes: 30,
        allowLateGraceProofHours: 12,
        teamLeaderboardOptInDefault: false,
      },
    },
  },
  {
    id: "custom",
    code: "CUSTOM",
    intensity: 1,
    label: { en: "Custom Pact", de: "Eigener Pact" },
    tagline: { en: "Tune every single clause.", de: "Jede Klausel frei einstellen." },
    description: {
      en: "Start flexible and lock down duration, individual target range, penalty, monthly cap, grace window (7–14 days), make-up bank, sick days, and credit rules.",
      de: "Starte flexibel und lege Dauer, Ziel-Bereich, Strafe, Monats-Cap, Nachfrist (7–14 Tage), Nachhol-Konto, Krankentage und Credit-System exakt fest.",
    },
    defaults: {
      durationWeeks: 26,
      workoutsPerWeek: 3,
      penaltyCents: 2000,
      payoutRule: "low_miss_split",
      rules: {
        allowedSources: ALL_SOURCES,
        allowedCategories: ALL_WORKOUT_CATEGORIES,
        requirePhotoWithApiSync: false,
        requireDay1MirrorPhoto: false,
        enableMonthlyMirrorCheckpoints: true,
        minDurationMinutes: 20,
        maxWorkoutsPerDay: 1,
        peerVetoWindowHours: 48,
        peerVetoThresholdPct: 50,
        manualRequiresApproval: true,
        annualFreezeAllowance: 2,
        allowSickVote: true,
        sickVoteThresholdPct: 50,
        gracePeriodHours: 168,
        limBillingCadence: "monthly",
        platformFeePct: 10,
        dropOffFeeCents: 0,
        maxMonthlyPenaltyCents: 20000,
        allowIndividualTargets: true,
        minWorkoutsPerWeek: 2,
        maxWorkoutsPerWeek: 7,
        makeUpWindowWeeks: 2,
        maxExtraMakeUpPerWeek: 2,
        allowHalfCreditWorkouts: true,
        maxHalfCreditsPerWeek: 1,
        sickDaysPerYear: 12,
        allowCycleRecoveryFlex: true,
        monthlyFlexCredits: 1,
        cycleFlexMode: "reduce_target",
        dedupWindowMinutes: 30,
        allowLateGraceProofHours: 12,
        teamLeaderboardOptInDefault: false,
      },
    },
  },
];

export function getPresetById(id: PresetId): PactPreset {
  return PACT_PRESETS.find((p) => p.id === id) ?? PACT_PRESETS[1];
}
