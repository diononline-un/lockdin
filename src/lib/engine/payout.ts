import type {
  EzSettlement,
  LedgerEntry,
  MakeUpCredit,
  Pact,
  PactMember,
  WeeklyEvaluation,
} from "../../db/schema";
import { computePenaltyForMissedUnits } from "./evaluator";
import { computeRealizedPotCents, computeSettledPrincipalByUser } from "./lim-billing";

export interface MemberSettlementSummary {
  userId: string;
  status: PactMember["status"];
  eligible: boolean;
  targetWorkoutsPerWeek: number;
  totalCompletedUnits: number;
  totalCompletedWorkouts: number;
  totalMissedUnits: number;
  totalMissedWorkouts: number;
  unusedSickCredits: number;
  totalVolumeKg: number;
  theoreticalPenaltyCents: number;
  settledContributionCents: number;
  healthBonusWeightPct: number;
  isWinner: boolean;
  payoutCents: number;
  refundCents: number;
}

export interface TransferInstruction {
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}

export interface PactSettlementResult {
  stakeMode: Pact["stakeMode"];
  payoutRule: Pact["payoutRule"];
  distributablePotCents: number;
  theoreticalPotCents: number;
  charityAmountCents: number;
  allTiedRefund: boolean;
  members: MemberSettlementSummary[];
  winnerUserIds: string[];
  payouts: Array<{ userId: string; amountCents: number }>;
  refunds: Array<{ userId: string; amountCents: number }>;
  openTransfers: TransferInstruction[];
}

/**
 * Hamilton largest-remainder integer allocator.
 * Guarantees `SUM(allocated cents) === totalCents` with zero floating-point money drift.
 */
export function allocateIntegerShares(
  totalCents: number,
  weightedEntries: Array<{ userId: string; weight: number }>
): Map<string, number> {
  const result = new Map<string, number>();
  const safeTotal = Math.max(0, Math.trunc(totalCents));
  if (safeTotal === 0 || weightedEntries.length === 0) {
    return result;
  }

  const positiveEntries = weightedEntries.filter((e) => e.weight > 0);
  const totalWeight = positiveEntries.reduce((sum, e) => sum + Math.trunc(e.weight), 0);
  if (totalWeight <= 0) {
    return result;
  }

  let allocatedSum = 0;
  const remainders: Array<{ userId: string; floor: number; remainder: bigint }> = [];
  const totalBig = BigInt(safeTotal);
  const weightSumBig = BigInt(totalWeight);

  for (const entry of positiveEntries) {
    const numerator = totalBig * BigInt(Math.trunc(entry.weight));
    const floorBig = numerator / weightSumBig;
    const remainder = numerator % weightSumBig;
    const floor = Number(floorBig);
    allocatedSum += floor;
    remainders.push({ userId: entry.userId, floor, remainder });
  }

  let leftover = safeTotal - allocatedSum;
  remainders.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
    return a.userId.localeCompare(b.userId);
  });

  for (const item of remainders) {
    const bonus = leftover > 0 ? 1 : 0;
    if (bonus > 0) leftover--;
    result.set(item.userId, item.floor + bonus);
  }

  return result;
}

/**
 * Greedy minimal-transfer debt simplification for EZ-Mode peer settlements.
 */
export function computeMinimalTransfers(
  netBalances: Map<string, number>
): TransferInstruction[] {
  const debtors: Array<{ userId: string; amountCents: number }> = [];
  const creditors: Array<{ userId: string; amountCents: number }> = [];

  for (const [userId, balance] of netBalances.entries()) {
    const rounded = Math.trunc(balance);
    if (rounded < 0) {
      debtors.push({ userId, amountCents: -rounded });
    } else if (rounded > 0) {
      creditors.push({ userId, amountCents: rounded });
    }
  }

  debtors.sort((a, b) => b.amountCents - a.amountCents || a.userId.localeCompare(b.userId));
  creditors.sort((a, b) => b.amountCents - a.amountCents || a.userId.localeCompare(b.userId));

  const transfers: TransferInstruction[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transferAmount = Math.min(debtor.amountCents, creditor.amountCents);

    if (transferAmount > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amountCents: transferAmount,
      });
    }

    debtor.amountCents -= transferAmount;
    creditor.amountCents -= transferAmount;

    if (debtor.amountCents === 0) i++;
    if (creditor.amountCents === 0) j++;
  }

  return transfers;
}

export function calculatePactSettlement(params: {
  pact: Pick<Pact, "stakeMode" | "payoutRule" | "penaltyCents">;
  members: Array<
    Pick<
      PactMember,
      "userId" | "status" | "targetWorkoutsPerWeek" | "sickCreditsAllowance" | "sickCreditsUsed"
    >
  >;
  evaluations: Array<
    Pick<
      WeeklyEvaluation,
      "userId" | "completedUnits" | "missedUnits" | "penaltyCents"
    >
  >;
  makeUpSlots: Array<Pick<MakeUpCredit, "userId" | "status" | "creditUnits">>;
  ledgerEntries: Array<
    Pick<LedgerEntry, "userId" | "type" | "status" | "amountCents" | "principalAmountCents">
  >;
  ezSettlements?: Array<
    Pick<EzSettlement, "fromUserId" | "toUserId" | "amountCents" | "status">
  >;
  volumeByUserKg?: Record<string, number>;
}): PactSettlementResult {
  const { pact, members, evaluations, makeUpSlots, ledgerEntries } = params;
  const ezSettlements = params.ezSettlements ?? [];
  const volumeByUserKg = params.volumeByUserKg ?? {};

  const settledContributions = computeSettledPrincipalByUser(ledgerEntries);

  const summaryByUser = new Map<string, MemberSettlementSummary>();
  let theoreticalPotCents = 0;

  for (const member of members) {
    const memberEvals = evaluations.filter((e) => e.userId === member.userId);
    const expiredSlots = makeUpSlots.filter(
      (s) => s.userId === member.userId && s.status === "expired_penalty"
    );

    const totalCompletedUnits = memberEvals.reduce((sum, e) => sum + e.completedUnits, 0);
    const totalMissedUnits = memberEvals.reduce((sum, e) => sum + e.missedUnits, 0);
    const evalPenalty = memberEvals.reduce((sum, e) => sum + Math.max(0, e.penaltyCents), 0);
    const expiredUnits = expiredSlots.reduce((sum, s) => sum + Math.max(0, s.creditUnits), 0);
    const expiredPenalty = computePenaltyForMissedUnits(pact.penaltyCents, expiredUnits);
    const theoreticalPenaltyCents = evalPenalty + expiredPenalty;

    if (member.status !== "withdrawn") {
      theoreticalPotCents += theoreticalPenaltyCents;
    }

    const unusedSickCredits = Math.max(
      0,
      member.sickCreditsAllowance - member.sickCreditsUsed
    );
    // CRITICAL [RT-K01]: Equal payout weight (100) for all winners so peers can never
    // infer Art. 9 sickCreditsUsed from payoutCents.
    const healthBonusWeightPct = 100;

    summaryByUser.set(member.userId, {
      userId: member.userId,
      status: member.status,
      eligible: member.status !== "withdrawn" && member.status !== "defaulted",
      targetWorkoutsPerWeek: member.targetWorkoutsPerWeek,
      totalCompletedUnits,
      totalCompletedWorkouts: Math.floor(totalCompletedUnits / 2),
      totalMissedUnits,
      totalMissedWorkouts: Math.ceil(totalMissedUnits / 2),
      unusedSickCredits,
      totalVolumeKg: Math.max(0, Math.round(volumeByUserKg[member.userId] ?? 0)),
      theoreticalPenaltyCents,
      settledContributionCents: settledContributions.get(member.userId) ?? 0,
      healthBonusWeightPct,
      isWinner: false,
      payoutCents: 0,
      refundCents: 0,
    });
  }

  // CRITICAL [K-01]: Locked-In Mode ONLY distributes realized settled principal.
  const distributablePotCents =
    pact.stakeMode === "locked_in_mode"
      ? computeRealizedPotCents(ledgerEntries)
      : theoreticalPotCents;

  const eligibleMembers = [...summaryByUser.values()].filter((m) => m.eligible);

  // Sort eligible members strictly on non-health metrics (RT-K01):
  // lowest missed, highest weekly target, total completed units, total volume lifted, userId.
  eligibleMembers.sort((a, b) => {
    if (a.totalMissedUnits !== b.totalMissedUnits) {
      return a.totalMissedUnits - b.totalMissedUnits;
    }
    if (b.targetWorkoutsPerWeek !== a.targetWorkoutsPerWeek) {
      return b.targetWorkoutsPerWeek - a.targetWorkoutsPerWeek;
    }
    if (b.totalCompletedUnits !== a.totalCompletedUnits) {
      return b.totalCompletedUnits - a.totalCompletedUnits;
    }
    if (b.totalVolumeKg !== a.totalVolumeKg) {
      return b.totalVolumeKg - a.totalVolumeKg;
    }
    return a.userId.localeCompare(b.userId);
  });

  const payouts: Array<{ userId: string; amountCents: number }> = [];
  const refunds: Array<{ userId: string; amountCents: number }> = [];
  let winnerUserIds: string[] = [];
  let charityAmountCents = 0;
  let allTiedRefund = false;
  let openTransfers: TransferInstruction[] = [];

  if (pact.payoutRule === "charity") {
    charityAmountCents = distributablePotCents;
  } else if (eligibleMembers.length === 0 && distributablePotCents > 0 && pact.stakeMode === "locked_in_mode") {
    // No eligible winners remain — refund settled principal pro-rata rather than retaining funds.
    allTiedRefund = true;
    const contributionWeights = [...summaryByUser.values()]
      .filter((m) => m.settledContributionCents > 0)
      .map((m) => ({ userId: m.userId, weight: m.settledContributionCents }));
    const refundShares = allocateIntegerShares(distributablePotCents, contributionWeights);

    for (const [userId, amountCents] of refundShares.entries()) {
      if (amountCents > 0) {
        refunds.push({ userId, amountCents });
        const member = summaryByUser.get(userId);
        if (member) member.refundCents = amountCents;
      }
    }
  } else if (eligibleMembers.length > 0 && distributablePotCents > 0) {
    let winners: MemberSettlementSummary[] = [];

    if (pact.payoutRule === "group_pot") {
      winners = eligibleMembers;
    } else if (pact.payoutRule === "low_miss_split") {
      const minMissed = eligibleMembers[0].totalMissedUnits;
      const topTarget = eligibleMembers[0].targetWorkoutsPerWeek;
      winners = eligibleMembers.filter(
        (m) => m.totalMissedUnits === minMissed && m.targetWorkoutsPerWeek === topTarget
      );
    } else {
      const top = eligibleMembers[0];
      winners = eligibleMembers.filter(
        (m) =>
          m.totalMissedUnits === top.totalMissedUnits &&
          m.targetWorkoutsPerWeek === top.targetWorkoutsPerWeek &&
          m.totalCompletedUnits === top.totalCompletedUnits &&
          m.totalVolumeKg === top.totalVolumeKg
      );
    }

    // Ineligible (defaulted/withdrawn) members who contributed to the pot LOST to surviving eligible members.
    const hasIneligibleContributors = [...summaryByUser.values()].some(
      (m) =>
        !m.eligible &&
        (pact.stakeMode === "locked_in_mode"
          ? m.settledContributionCents > 0
          : m.theoreticalPenaltyCents > 0)
    );

    // CRITICAL [M-03]: If ALL eligible members (>= 2) tie completely AND no ineligible member
    // funded the pot, refund pro-rata instead of pocketing funds.
    const everyoneTied =
      !hasIneligibleContributors &&
      eligibleMembers.length >= 2 &&
      (pact.payoutRule === "low_miss_split" || pact.payoutRule === "tie_breaker_workouts") &&
      winners.length === eligibleMembers.length &&
      eligibleMembers.every((m) => m.totalMissedUnits === eligibleMembers[0].totalMissedUnits);

    if (everyoneTied) {
      allTiedRefund = true;
      if (pact.stakeMode === "locked_in_mode") {
        const contributionWeights = [...summaryByUser.values()]
          .filter((m) => m.settledContributionCents > 0)
          .map((m) => ({ userId: m.userId, weight: m.settledContributionCents }));
        const refundShares = allocateIntegerShares(distributablePotCents, contributionWeights);

        for (const [userId, amountCents] of refundShares.entries()) {
          if (amountCents > 0) {
            refunds.push({ userId, amountCents });
            const member = summaryByUser.get(userId);
            if (member) member.refundCents = amountCents;
          }
        }
      }
      // In EZ-Mode when all eligible members tied, no debt transfers are owed.
    } else {
      winnerUserIds = winners.map((w) => w.userId);
      for (const winner of winners) {
        winner.isWinner = true;
      }

      // CRITICAL [RT-K01]: Every winner receives equal weight (100) — zero Art. 9 side-channel.
      const shares = allocateIntegerShares(
        distributablePotCents,
        winners.map((w) => ({ userId: w.userId, weight: 100 }))
      );

      for (const [userId, amountCents] of shares.entries()) {
        if (amountCents > 0) {
          payouts.push({ userId, amountCents });
          const member = summaryByUser.get(userId);
          if (member) member.payoutCents = amountCents;
        }
      }
    }
  }

  // EZ-Mode minimal transfers adjusted for confirmed P2P settlements.
  if (pact.stakeMode === "ez_mode" && !allTiedRefund && pact.payoutRule !== "charity") {
    const netBalances = new Map<string, number>();

    for (const member of summaryByUser.values()) {
      if (member.status === "withdrawn") continue;
      netBalances.set(member.userId, member.payoutCents - member.theoreticalPenaltyCents);
    }

    for (const s of ezSettlements) {
      if (s.status !== "confirmed") continue;
      const amt = Math.max(0, Math.trunc(s.amountCents));
      if (amt === 0) continue;
      netBalances.set(s.fromUserId, (netBalances.get(s.fromUserId) ?? 0) + amt);
      netBalances.set(s.toUserId, (netBalances.get(s.toUserId) ?? 0) - amt);
    }

    openTransfers = computeMinimalTransfers(netBalances);
  }

  return {
    stakeMode: pact.stakeMode,
    payoutRule: pact.payoutRule,
    distributablePotCents,
    theoreticalPotCents,
    charityAmountCents,
    allTiedRefund,
    members: [...summaryByUser.values()],
    winnerUserIds,
    payouts,
    refunds,
    openTransfers,
  };
}
