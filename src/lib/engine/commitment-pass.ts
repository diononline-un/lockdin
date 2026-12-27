import type {
  CommitmentPassStatus,
  CommitmentTier,
  InvoiceKind,
  PactRules,
  WeeklyEvaluation,
} from "../../db/schema";
import { getConfig } from "../config";

export type CommitmentTierId = CommitmentTier;

export const COMMITMENT_PASS_BLOCKS_TOTAL = 13;
export const COMMITMENT_PASS_WEEKS_PER_BLOCK = 4;
export const COMMITMENT_PASS_DURATION_WEEKS = 52;
export const COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK = 3;
/** Half-units (2 units = 1 full verified workout); 3 workouts/week = 6 units/week. */
export const COMMITMENT_PASS_REQUIRED_UNITS_PER_WEEK =
  COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK * 2;
export const COMMITMENT_PASS_MIN_SERVICE_FEE_CENTS = 1000;
export const COMMITMENT_PASS_MAX_SERVICE_FEE_CENTS = 3900;

export interface CommitmentTierDefinition {
  id: CommitmentTierId;
  label: "IRON" | "TITANIUM" | "OBSIDIAN";
  grossAmountCents: number;
  tagline: {
    en: string;
    de: string;
  };
}

export const COMMITMENT_PASS_TIERS: Record<CommitmentTierId, CommitmentTierDefinition> = {
  iron: {
    id: "iron",
    label: "IRON",
    grossAmountCents: 10000,
    tagline: {
      en: "€100 year-long discipline pass. Prove 3x/week and earn back your cashback principal.",
      de: "100 € Jahres-Disziplinpass. Beweise 3x/Woche und hol dir deinen Cashback-Einsatz zurück.",
    },
  },
  titanium: {
    id: "titanium",
    label: "TITANIUM",
    grossAmountCents: 20000,
    tagline: {
      en: "€200 high-conviction commitment. Zero freezes, real proof only.",
      de: "200 € Commitment mit echtem Gewicht. Keine Pausen, nur echte Nachweise.",
    },
  },
  obsidian: {
    id: "obsidian",
    label: "OBSIDIAN",
    grossAmountCents: 30000,
    tagline: {
      en: "€300 maximum skin-in-the-game. Built for unstoppable 52-week consistency.",
      de: "300 € maximaler Eigenanteil. Für kompromisslose 52-Wochen-Konstanz.",
    },
  },
};

export type CommitmentPassInvoiceKind =
  | "commitment_pass_iron"
  | "commitment_pass_titanium"
  | "commitment_pass_obsidian";

export function isCommitmentPassInvoiceKind(
  kind: string
): kind is CommitmentPassInvoiceKind {
  return (
    kind === "commitment_pass_iron" ||
    kind === "commitment_pass_titanium" ||
    kind === "commitment_pass_obsidian"
  );
}

export function getInvoiceKindForCommitmentTier(
  tier: CommitmentTierId
): CommitmentPassInvoiceKind {
  switch (tier) {
    case "iron":
      return "commitment_pass_iron";
    case "titanium":
      return "commitment_pass_titanium";
    case "obsidian":
      return "commitment_pass_obsidian";
  }
}

export function getCommitmentTierFromInvoiceKind(kind: string): CommitmentTierId | null {
  switch (kind) {
    case "commitment_pass_iron":
      return "iron";
    case "commitment_pass_titanium":
      return "titanium";
    case "commitment_pass_obsidian":
      return "obsidian";
    default:
      return null;
  }
}

function clampServiceFeeCents(rawFeeCents: number): number {
  const safe = Math.trunc(rawFeeCents);
  return Math.min(
    COMMITMENT_PASS_MAX_SERVICE_FEE_CENTS,
    Math.max(COMMITMENT_PASS_MIN_SERVICE_FEE_CENTS, safe)
  );
}

/**
 * Splits `maxCashbackCents` across `blocksTotal` integer-cent blocks with zero drift.
 * Remainder cents (+1c) are allocated deterministically to the earliest blocks so
 * `SUM(returned) === maxCashbackCents` strictly.
 */
export function allocateBlockCashbackShares(
  maxCashbackCents: number,
  blocksTotal = COMMITMENT_PASS_BLOCKS_TOTAL
): number[] {
  const count = Math.trunc(blocksTotal);
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error("blocksTotal must be a positive integer.");
  }

  const safeMax = Math.max(0, Math.trunc(maxCashbackCents));
  const baseShare = Math.floor(safeMax / count);
  const remainder = safeMax % count;

  const shares: number[] = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    shares[i] = i < remainder ? baseShare + 1 : baseShare;
  }
  return shares;
}

export interface CommitmentTierPricing {
  tier: CommitmentTierId;
  grossAmountCents: number;
  serviceFeeCents: number;
  maxCashbackCents: number;
  perBlockCashbackCents: number;
}

/**
 * Computes exact integer-cent pricing for a Commitment Cashback Pass tier.
 * Always derives the non-refundable service fee from server config when omitted.
 */
export function computeCommitmentTierPricing(
  tier: CommitmentTierId,
  serviceFeeCents?: number
): CommitmentTierPricing {
  const def = COMMITMENT_PASS_TIERS[tier];
  const rawFee =
    serviceFeeCents === undefined
      ? getConfig().commitmentPassServiceFeeCents
      : serviceFeeCents;
  const clampedFee = clampServiceFeeCents(rawFee);
  if (clampedFee > def.grossAmountCents) {
    throw new Error("Service fee cannot exceed tier gross amount.");
  }

  const maxCashbackCents = def.grossAmountCents - clampedFee;
  const perBlockCashbackCents = Math.floor(
    maxCashbackCents / COMMITMENT_PASS_BLOCKS_TOTAL
  );

  return {
    tier,
    grossAmountCents: def.grossAmountCents,
    serviceFeeCents: clampedFee,
    maxCashbackCents,
    perBlockCashbackCents,
  };
}

export interface LockedCommitmentPactRules extends PactRules {
  durationWeeks: 52;
  workoutsPerWeek: 3;
}

/**
 * Builds immutable, strict solo-proof rules for Commitment Cashback Passes.
 * Strictly forbids manual check-ins, freezes, sick credits, flex, half-credits,
 * make-up deferrals, and BGB-void drop-off fees.
 */
export function buildLockedCommitmentPactRules(): LockedCommitmentPactRules {
  return {
    durationWeeks: 52,
    workoutsPerWeek: 3,
    allowedSources: ["photo", "hevy", "strava", "ios_shortcut"],
    requirePhotoWithApiSync: true,
    requireDay1MirrorPhoto: false,
    enableMonthlyMirrorCheckpoints: false,
    minDurationMinutes: 25,
    maxWorkoutsPerDay: 1,
    peerVetoWindowHours: 0,
    peerVetoThresholdPct: 100,
    manualRequiresApproval: true,
    annualFreezeAllowance: 0,
    allowSickVote: false,
    sickVoteThresholdPct: 100,
    gracePeriodHours: 168,
    limBillingCadence: "monthly",
    platformFeePct: 0,
    dropOffFeeCents: 0,
    maxMonthlyPenaltyCents: 1000,
    allowIndividualTargets: false,
    minWorkoutsPerWeek: 3,
    maxWorkoutsPerWeek: 3,
    makeUpWindowWeeks: 0,
    maxExtraMakeUpPerWeek: 0,
    allowHalfCreditWorkouts: false,
    maxHalfCreditsPerWeek: 0,
    sickDaysPerYear: 0,
    allowCycleRecoveryFlex: false,
    monthlyFlexCredits: 0,
    cycleFlexMode: "reduce_target",
    dedupWindowMinutes: 30,
    allowLateGraceProofHours: 12,
    teamLeaderboardOptInDefault: false,
  };
}

export interface EvaluateCommitmentBlockInput {
  blockIndex: number;
  weekEvaluations: Array<
    Pick<WeeklyEvaluation, "weekIndex" | "completedUnits" | "missedUnits">
  >;
  blocksTotal?: number;
  maxCashbackCents: number;
  requiredUnitsPerWeek?: number;
}

export interface EvaluateCommitmentBlockResult {
  ready: boolean;
  passed: boolean;
  cashbackDeltaCents: number;
  forfeitedDeltaCents: number;
}

/**
 * Evaluates a single 4-week block (`blockIndex * 4` .. `blockIndex * 4 + 3`).
 * All 4 weeks must have finalized `weeklyEvaluations` rows before the block is ready.
 * Passing requires ZERO missed units and >= 6 verified real-proof units (3 full workouts)
 * in every week of the block.
 */
export function evaluateCommitmentBlock(
  input: EvaluateCommitmentBlockInput
): EvaluateCommitmentBlockResult {
  const blocksTotal = Math.trunc(input.blocksTotal ?? COMMITMENT_PASS_BLOCKS_TOTAL);
  const blockIndex = Math.trunc(input.blockIndex);
  const requiredUnits = Math.trunc(
    input.requiredUnitsPerWeek ?? COMMITMENT_PASS_REQUIRED_UNITS_PER_WEEK
  );

  if (
    !Number.isInteger(blocksTotal) ||
    blocksTotal <= 0 ||
    !Number.isInteger(blockIndex) ||
    blockIndex < 0 ||
    blockIndex >= blocksTotal
  ) {
    return {
      ready: false,
      passed: false,
      cashbackDeltaCents: 0,
      forfeitedDeltaCents: 0,
    };
  }

  const evalByWeek = new Map<
    number,
    Pick<WeeklyEvaluation, "weekIndex" | "completedUnits" | "missedUnits">
  >();
  for (const row of input.weekEvaluations) {
    evalByWeek.set(row.weekIndex, row);
  }

  const startWeek = blockIndex * COMMITMENT_PASS_WEEKS_PER_BLOCK;
  let allPassed = true;

  for (let offset = 0; offset < COMMITMENT_PASS_WEEKS_PER_BLOCK; offset++) {
    const weekEval = evalByWeek.get(startWeek + offset);
    if (!weekEval) {
      return {
        ready: false,
        passed: false,
        cashbackDeltaCents: 0,
        forfeitedDeltaCents: 0,
      };
    }
    if (weekEval.missedUnits !== 0 || weekEval.completedUnits < requiredUnits) {
      allPassed = false;
    }
  }

  const shares = allocateBlockCashbackShares(input.maxCashbackCents, blocksTotal);
  const blockShareCents = shares[blockIndex] ?? 0;

  return allPassed
    ? {
        ready: true,
        passed: true,
        cashbackDeltaCents: blockShareCents,
        forfeitedDeltaCents: 0,
      }
    : {
        ready: true,
        passed: false,
        cashbackDeltaCents: 0,
        forfeitedDeltaCents: blockShareCents,
      };
}

export interface CommitmentPassReserveRow {
  status: CommitmentPassStatus;
  grossAmountCents: number;
  serviceFeeCents: number;
  maxCashbackCents: number;
  earnedCashbackCents: number;
  forfeitedCents: number;
  refundedCashbackCents: number;
}

export interface CommitmentReserveSummary {
  totalGrossCollectedCents: number;
  recognizedServiceRevenueCents: number;
  forfeitedRevenueCents: number;
  reservedCashbackLiabilityCents: number;
  alreadyRefundedCents: number;
}

/**
 * Operator reserve invariant calculator.
 * Guarantees customer cashback principal (unforfeited & unrefunded) stays strictly
 * segregated from recognized platform revenue so liabilities are never spent.
 *
 * Balance identity for collected passes:
 * `totalGrossCollectedCents === recognizedServiceRevenueCents + forfeitedRevenueCents + reservedCashbackLiabilityCents + alreadyRefundedCents`
 */
export function computeCommitmentReserveSummary(
  passes: CommitmentPassReserveRow[]
): CommitmentReserveSummary {
  let totalGrossCollectedCents = 0;
  let recognizedServiceRevenueCents = 0;
  let forfeitedRevenueCents = 0;
  let reservedCashbackLiabilityCents = 0;
  let alreadyRefundedCents = 0;

  for (const pass of passes) {
    if (pass.status === "pending_payment") {
      continue;
    }

    if (pass.status === "refunded") {
      alreadyRefundedCents += Math.max(0, Math.trunc(pass.refundedCashbackCents));
      continue;
    }

    const gross = Math.max(0, Math.trunc(pass.grossAmountCents));
    const serviceFee = Math.max(0, Math.trunc(pass.serviceFeeCents));
    const maxCashback = Math.max(0, Math.trunc(pass.maxCashbackCents));
    const forfeited = Math.max(0, Math.trunc(pass.forfeitedCents));
    const refunded = Math.max(0, Math.trunc(pass.refundedCashbackCents));
    const liability = Math.max(0, maxCashback - forfeited - refunded);

    totalGrossCollectedCents += gross;
    recognizedServiceRevenueCents += serviceFee;
    forfeitedRevenueCents += forfeited;
    reservedCashbackLiabilityCents += liability;
    alreadyRefundedCents += refunded;
  }

  return {
    totalGrossCollectedCents,
    recognizedServiceRevenueCents,
    forfeitedRevenueCents,
    reservedCashbackLiabilityCents,
    alreadyRefundedCents,
  };
}

export function isValidCommitmentPassInvoiceKind(kind: InvoiceKind): boolean {
  return isCommitmentPassInvoiceKind(kind);
}
