import type { LedgerEntry, PayoutRule, StakeMode } from "../../db/schema";
import { isLimP2pEnabled } from "../config";
import { sha256Hex } from "../crypto";

export interface LimMonthlyChargeCalculation {
  principalAmountCents: number;
  feeAmountCents: number;
  totalChargeCents: number;
  waivedByCapCents: number;
}

/**
 * Regulatory gate ([K-02]): Blocks LIM P2P money pots unless explicitly enabled
 * after legal clearance (`ENABLE_LIM_P2P_POTS=true`), and blocks unsupported LIM payout rules.
 */
export function assertLimAllowedForPact(
  stakeMode: StakeMode,
  payoutRule: PayoutRule
): { ok: true } | { ok: false; code: "LIM_DISABLED" | "LIM_PAYOUT_RULE_UNSUPPORTED"; error: string } {
  if (stakeMode !== "locked_in_mode") {
    return { ok: true };
  }

  if (!isLimP2pEnabled()) {
    return {
      ok: false,
      code: "LIM_DISABLED",
      error:
        "Locked-In Mode (LIM) P2P money pots are disabled by default pending BaFin/ZAG clearance. Please use EZ-Mode.",
    };
  }

  if (payoutRule === "group_pot" || payoutRule === "charity") {
    return {
      ok: false,
      code: "LIM_PAYOUT_RULE_UNSUPPORTED",
      error:
        "Locked-In Mode supports only low_miss_split and tie_breaker_workouts payout rules.",
    };
  }

  return { ok: true };
}

/**
 * Computes monthly aggregate LIM charge in integer cents, strictly enforcing `maxMonthlyPenaltyCents`
 * and adding the server-side `platformFeePct` on top of capped principal.
 */
export function computeLimMonthlyCharge(params: {
  unpaidPrincipalCents: number;
  alreadyBilledPrincipalInMonthCents: number;
  maxMonthlyPenaltyCents: number;
  platformFeePct: number;
}): LimMonthlyChargeCalculation {
  const safeUnpaid = Math.max(0, Math.trunc(params.unpaidPrincipalCents));
  const safeAlreadyBilled = Math.max(0, Math.trunc(params.alreadyBilledPrincipalInMonthCents));
  const safeCap = Math.max(0, Math.trunc(params.maxMonthlyPenaltyCents));
  const safeFeePct = Math.max(0, Math.min(25, Math.trunc(params.platformFeePct)));

  const remainingCapCents = Math.max(0, safeCap - safeAlreadyBilled);
  const principalAmountCents = Math.min(safeUnpaid, remainingCapCents);
  const waivedByCapCents = Math.max(0, safeUnpaid - principalAmountCents);
  const feeAmountCents = Math.round((principalAmountCents * safeFeePct) / 100);
  const totalChargeCents = principalAmountCents + feeAmountCents;

  return {
    principalAmountCents,
    feeAmountCents,
    totalChargeCents,
    waivedByCapCents,
  };
}

/**
 * CRITICAL [K-01 / RT-K03-A] DOUBLE-ENTRY REALIZED-POT INVARIANT:
 * Payouts may ONLY come from settled, undisputed principal:
 *   SUM(lim_monthly_charge.principalAmountCents WHERE status IN ('settled','refunded','disputed'))
 *   - SUM(settled refund/dispute_clawback.principalAmountCents)
 *   - SUM(pending/settled payout.amountCents)
 * clamped at >= 0.
 *
 * Including 'refunded' and 'disputed' collected charges prevents 2× double-deduction when a
 * charge's status flips alongside its offsetting settled refund/dispute_clawback ledger row.
 * NEVER counts theoretical `weekly_penalty`, `pending`, `grace_period`, `defaulted`,
 * `failed`, or `platform_fee` rows.
 */
function isCollectedLimChargeStatus(status: LedgerEntry["status"]): boolean {
  return status === "settled" || status === "refunded" || status === "disputed";
}

export function computeRealizedPotCents(
  ledgerRows: Array<
    Pick<LedgerEntry, "type" | "status" | "amountCents" | "principalAmountCents">
  >
): number {
  let collectedPrincipal = 0;
  let clawedBackPrincipal = 0;
  let paidOut = 0;

  for (const row of ledgerRows) {
    if (row.type === "lim_monthly_charge" && isCollectedLimChargeStatus(row.status)) {
      collectedPrincipal += Math.max(0, Math.trunc(row.principalAmountCents));
    } else if (
      (row.type === "refund" || row.type === "dispute_clawback") &&
      row.status === "settled"
    ) {
      clawedBackPrincipal += Math.max(0, Math.trunc(row.principalAmountCents));
    } else if (
      row.type === "payout" &&
      (row.status === "pending" || row.status === "settled")
    ) {
      paidOut += Math.max(0, Math.trunc(row.amountCents));
    }
  }

  return Math.max(0, collectedPrincipal - clawedBackPrincipal - paidOut);
}

/**
 * Computes each member's net settled principal contributions (used for M-03 pro-rata refunds).
 * Uses the same double-entry collected-minus-clawback formula as `computeRealizedPotCents` (RT-K03-A).
 */
export function computeSettledPrincipalByUser(
  ledgerRows: Array<
    Pick<LedgerEntry, "userId" | "type" | "status" | "principalAmountCents">
  >
): Map<string, number> {
  const byUser = new Map<string, number>();

  for (const row of ledgerRows) {
    if (row.type === "lim_monthly_charge" && isCollectedLimChargeStatus(row.status)) {
      const prev = byUser.get(row.userId) ?? 0;
      byUser.set(row.userId, prev + Math.max(0, Math.trunc(row.principalAmountCents)));
    } else if (
      (row.type === "refund" || row.type === "dispute_clawback") &&
      row.status === "settled"
    ) {
      const prev = byUser.get(row.userId) ?? 0;
      byUser.set(row.userId, prev - Math.max(0, Math.trunc(row.principalAmountCents)));
    }
  }

  for (const [userId, val] of byUser.entries()) {
    byUser.set(userId, Math.max(0, val));
  }

  return byUser;
}

export function getBillingMonthUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export interface PendingMonthlyPenaltyGroup {
  pactId: string;
  userId: string;
  billingMonth: string;
  entryIds: string[];
  principalCents: number;
}

/**
 * Groups ALL unpaid prior-month `weekly_penalty` ledger rows ([H-07]) so billing runs
 * recover missed days even if cron did not execute strictly on day 1 of the month.
 */
export function groupUnpaidWeeklyPenaltiesByMember(
  entries: Array<
    Pick<
      LedgerEntry,
      "id" | "pactId" | "userId" | "type" | "status" | "amountCents" | "billingMonth" | "createdAt"
    >
  >,
  currentBillingMonth: string
): PendingMonthlyPenaltyGroup[] {
  const groups = new Map<string, PendingMonthlyPenaltyGroup>();

  for (const entry of entries) {
    if (entry.type !== "weekly_penalty" || entry.status !== "pending") continue;
    const entryMonth = entry.billingMonth ?? getBillingMonthUtc(entry.createdAt);
    // Collect any pending penalty from strictly prior months (not just previous month on day 1).
    if (entryMonth >= currentBillingMonth) continue;

    const key = `${entry.pactId}:${entry.userId}:${entryMonth}`;
    const existing = groups.get(key);
    if (existing) {
      existing.entryIds.push(entry.id);
      existing.principalCents += Math.max(0, Math.trunc(entry.amountCents));
    } else {
      groups.set(key, {
        pactId: entry.pactId,
        userId: entry.userId,
        billingMonth: entryMonth,
        entryIds: [entry.id],
        principalCents: Math.max(0, Math.trunc(entry.amountCents)),
      });
    }
  }

  return [...groups.values()].sort((a, b) => {
    if (a.billingMonth !== b.billingMonth) return a.billingMonth.localeCompare(b.billingMonth);
    if (a.pactId !== b.pactId) return a.pactId.localeCompare(b.pactId);
    return a.userId.localeCompare(b.userId);
  });
}

function computeBatchHash(entryIds: string[]): string {
  const sorted = [...entryIds].sort();
  return sha256Hex(sorted.join(",")).slice(0, 12);
}

/**
 * Deterministic batch-hashed externalRef so late-finalized penalties in the same
 * billing month produce a distinct settlement batch while honoring `maxMonthlyPenaltyCents` (RT-H04).
 */
export function buildLimMonthlyExternalRef(
  userId: string,
  billingMonth: string,
  entryIds: string[]
): string {
  const batchHash = computeBatchHash(entryIds);
  return `lim_monthly:${userId}:${billingMonth}:${batchHash}`;
}

export function buildLimMonthlyIdempotencyKey(
  pactId: string,
  userId: string,
  billingMonth: string,
  entryIds?: string[]
): string {
  if (entryIds && entryIds.length > 0) {
    return `lim:${pactId}:${userId}:${billingMonth}:${computeBatchHash(entryIds)}`;
  }
  return `lim:${pactId}:${userId}:${billingMonth}`;
}

export interface AdditiveEscrowClawbackResult {
  deltaPrincipalCents: number;
  deltaFeeCents: number;
  newTotalPrincipalClawedBackCents: number;
  isFullyRefunded: boolean;
}

/**
 * Computes additive per-event principal & fee clawback for PSP webhooks
 * (Mangopay/Lemonway) whose refund/dispute endpoints report PER-EVENT amounts
 * rather than cumulative totals (HOCH-04 / K-01).
 */
export function computeAdditiveEscrowClawback(params: {
  chargePrincipalCents: number;
  chargeFeeCents: number;
  alreadyClawedBackPrincipalCents: number;
  alreadyRefundedFeeCents: number;
  eventAmountCents: number | null;
  isDispute: boolean;
}): AdditiveEscrowClawbackResult {
  const chargePrincipal = Math.max(0, Math.trunc(params.chargePrincipalCents));
  const chargeFee = Math.max(0, Math.trunc(params.chargeFeeCents));
  const alreadyPrincipal = Math.max(0, Math.trunc(params.alreadyClawedBackPrincipalCents));
  const alreadyFee = Math.max(0, Math.trunc(params.alreadyRefundedFeeCents));

  const remainingPrincipal = Math.max(0, chargePrincipal - alreadyPrincipal);
  const remainingFee = params.isDispute ? 0 : Math.max(0, chargeFee - alreadyFee);

  let deltaFeeCents: number;
  let deltaPrincipalCents: number;

  if (params.eventAmountCents === null) {
    deltaFeeCents = remainingFee;
    deltaPrincipalCents = remainingPrincipal;
  } else {
    const eventAmount = Math.max(0, Math.trunc(params.eventAmountCents));
    deltaFeeCents = params.isDispute ? 0 : Math.min(remainingFee, eventAmount);
    const remainingAfterFee = Math.max(0, eventAmount - deltaFeeCents);
    deltaPrincipalCents = Math.min(remainingPrincipal, remainingAfterFee);
  }

  const newTotalPrincipalClawedBackCents = alreadyPrincipal + deltaPrincipalCents;
  return {
    deltaPrincipalCents,
    deltaFeeCents,
    newTotalPrincipalClawedBackCents,
    isFullyRefunded: !params.isDispute && newTotalPrincipalClawedBackCents >= chargePrincipal,
  };
}

