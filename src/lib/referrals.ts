import { and, eq, inArray, lte } from "drizzle-orm";
import { db, type Database } from "../db";
import {
  invoices,
  referralCommissions,
  users,
  type Invoice,
  type User,
} from "../db/schema";
import { getConfig } from "./config";
import { normalizeEmailForDedup } from "./crypto";
import { isCommitmentPassInvoiceKind } from "./engine/commitment-pass";

export const REFERRAL_COMMISSION_RATE_PCT = 50;
export const REFERRAL_HOLD_DAYS = 30;
const HOLD_MS = REFERRAL_HOLD_DAYS * 24 * 60 * 60 * 1000;

type DbExecutor = Pick<Database, "select" | "insert" | "update">;

export interface AntiSelfReferralCheckInput {
  referrerUser: Pick<User, "id" | "email" | "normalizedEmail" | "stripeCardFingerprint">;
  referredUser: Pick<User, "id" | "email" | "normalizedEmail" | "stripeCardFingerprint">;
  cardFingerprint?: string | null;
  ipHash?: string | null;
  referrerRecentIpHashes?: string[];
}

export function checkAntiSelfReferral(
  input: AntiSelfReferralCheckInput
): { allowed: true } | { allowed: false; reason: string } {
  const { referrerUser, referredUser } = input;

  if (referrerUser.id === referredUser.id) {
    return { allowed: false, reason: "SELF_REFERRAL_USER_ID" };
  }

  const referrerNormEmail = normalizeEmailForDedup(
    referrerUser.normalizedEmail || referrerUser.email
  );
  const referredNormEmail = normalizeEmailForDedup(
    referredUser.normalizedEmail || referredUser.email
  );
  if (referrerNormEmail === referredNormEmail) {
    return { allowed: false, reason: "SELF_REFERRAL_EMAIL" };
  }

  const referredFp = input.cardFingerprint ?? referredUser.stripeCardFingerprint;
  if (
    referredFp &&
    referrerUser.stripeCardFingerprint &&
    referredFp === referrerUser.stripeCardFingerprint
  ) {
    return { allowed: false, reason: "SELF_REFERRAL_CARD_FINGERPRINT" };
  }

  if (
    input.ipHash &&
    input.referrerRecentIpHashes &&
    input.referrerRecentIpHashes.includes(input.ipHash)
  ) {
    return { allowed: false, reason: "SELF_REFERRAL_IP_MATCH" };
  }

  return { allowed: true };
}

/**
 * Records an idempotent 50% true-net referral commission on eligible invoices ONLY:
 * - Season Passes (`season_pass_solo`, `season_pass_group`): 50% of true net after VAT & MoR fee.
 * - Commitment Cashback Passes (`commitment_pass_iron/titanium/obsidian`): strictly 50% of the
 *   net non-refundable fixed `serviceFeeCents` (NEVER the refundable €100/€200/€300 cashback principal!).
 * - LIM service fees / penalty pots: strictly 0% commission ([K-08], [M-05]).
 */
export async function recordReferralCommissionForInvoice(
  tx: DbExecutor,
  invoice: Pick<
    Invoice,
    | "id"
    | "kind"
    | "status"
    | "grossAmountCents"
    | "vatAmountCents"
    | "morFeeCents"
    | "createdAt"
  > & { netAmountCents?: number },
  referredUser: Pick<
    User,
    "id" | "email" | "normalizedEmail" | "referredByUserId" | "stripeCardFingerprint"
  >,
  options?: {
    cardFingerprint?: string | null;
    ipHash?: string | null;
    referrerRecentIpHashes?: string[];
    /** Optional precomputed commissionable net basis (still strictly capped for Commitment Passes). */
    commissionableNetCents?: number;
    /** Optional server-recorded gross fixed service fee for Commitment Passes. */
    serviceFeeCents?: number;
  }
): Promise<{ created: boolean; reason?: string; commissionCents?: number }> {
  const isSeasonPass =
    invoice.kind === "season_pass_solo" || invoice.kind === "season_pass_group";
  const isCommitmentPass = isCommitmentPassInvoiceKind(invoice.kind);

  if (!isSeasonPass && !isCommitmentPass) {
    return { created: false, reason: "NON_COMMISSIONABLE_INVOICE_KIND" };
  }

  if (invoice.status !== "paid") {
    return { created: false, reason: "INVOICE_NOT_PAID" };
  }

  if (!referredUser.referredByUserId) {
    return { created: false, reason: "NO_REFERRER" };
  }

  const referrerRows = await tx
    .select()
    .from(users)
    .where(eq(users.id, referredUser.referredByUserId))
    .limit(1);

  if (referrerRows.length === 0 || referrerRows[0].deletedAt) {
    return { created: false, reason: "REFERRER_NOT_FOUND" };
  }

  const check = checkAntiSelfReferral({
    referrerUser: referrerRows[0],
    referredUser,
    cardFingerprint: options?.cardFingerprint,
    ipHash: options?.ipHash,
    referrerRecentIpHashes: options?.referrerRecentIpHashes,
  });

  if (!check.allowed) {
    return { created: false, reason: check.reason };
  }

  const computedNetCents = Math.max(
    0,
    Math.trunc(invoice.grossAmountCents) -
      Math.trunc(invoice.vatAmountCents) -
      Math.trunc(invoice.morFeeCents)
  );
  const invoiceNetCents =
    typeof invoice.netAmountCents === "number" && Number.isFinite(invoice.netAmountCents)
      ? Math.max(0, Math.min(computedNetCents, Math.trunc(invoice.netAmountCents)))
      : computedNetCents;

  let netBasisCents = computedNetCents;
  if (isCommitmentPass) {
    // CRITICAL INVARIANT: Creator commissions can NEVER draw from refundable cashback principal.
    const feeGrossCents = Math.min(
      Math.max(0, Math.trunc(invoice.grossAmountCents)),
      Math.max(
        0,
        Math.trunc(options?.serviceFeeCents ?? getConfig().commitmentPassServiceFeeCents)
      )
    );
    const feeVatCents = Math.max(0, feeGrossCents - Math.round((feeGrossCents * 100) / 119));
    const netServiceFeeBasis = Math.max(
      0,
      feeGrossCents - feeVatCents - Math.max(0, Math.trunc(invoice.morFeeCents))
    );

    netBasisCents = Math.min(invoiceNetCents, netServiceFeeBasis);
    if (
      typeof options?.commissionableNetCents === "number" &&
      Number.isFinite(options.commissionableNetCents)
    ) {
      netBasisCents = Math.min(
        netBasisCents,
        Math.max(0, Math.trunc(options.commissionableNetCents))
      );
    }
  }

  const commissionCents = Math.floor((netBasisCents * REFERRAL_COMMISSION_RATE_PCT) / 100);
  if (commissionCents <= 0) {
    return { created: false, reason: "ZERO_COMMISSION" };
  }

  const holdUntilAt = new Date(invoice.createdAt.getTime() + HOLD_MS);

  const inserted = await tx
    .insert(referralCommissions)
    .values({
      referrerUserId: referrerRows[0].id,
      referredUserId: referredUser.id,
      invoiceId: invoice.id,
      grossAmountCents: invoice.grossAmountCents,
      netBasisCents,
      commissionCents,
      status: "held",
      holdUntilAt,
    })
    .onConflictDoNothing({ target: referralCommissions.invoiceId })
    .returning({ id: referralCommissions.id });

  if (inserted.length === 0) {
    return { created: false, reason: "ALREADY_RECORDED" };
  }

  return { created: true, commissionCents };
}

/**
 * CRITICAL [K-08]: Claws back referral commission on invoice refund/dispute
 * EVEN IF the commission was already promoted to `"payable"`.
 * Leaves `"paid"` rows flagged for manual finance recovery.
 */
export async function clawbackReferralCommissionForInvoice(
  tx: DbExecutor,
  invoiceId: string,
  now = new Date()
): Promise<
  | { action: "none" }
  | { action: "clawed_back"; commissionId: string; previousStatus: string }
  | { action: "manual_recovery_required"; commissionId: string; commissionCents: number }
> {
  const existingRows = await tx
    .select()
    .from(referralCommissions)
    .where(eq(referralCommissions.invoiceId, invoiceId))
    .limit(1);

  if (existingRows.length === 0) {
    return { action: "none" };
  }

  const row = existingRows[0];
  if (row.status === "refunded") {
    return { action: "none" };
  }

  if (row.status === "paid") {
    console.warn(
      `[LOCKDIN][REFERRAL] Invoice ${invoiceId} refunded after commission ${row.id} (${row.commissionCents}c) was already paid; manual recovery required.`
    );
    return {
      action: "manual_recovery_required",
      commissionId: row.id,
      commissionCents: row.commissionCents,
    };
  }

  const updated = await tx
    .update(referralCommissions)
    .set({
      status: "refunded",
      refundedAt: now,
    })
    .where(
      and(
        eq(referralCommissions.id, row.id),
        inArray(referralCommissions.status, ["held", "payable"])
      )
    )
    .returning({ id: referralCommissions.id });

  if (updated.length === 0) {
    return { action: "none" };
  }

  return {
    action: "clawed_back",
    commissionId: row.id,
    previousStatus: row.status,
  };
}

/**
 * Promotes matured 30-day held commissions to `"payable"` strictly if their invoice remains `"paid"`.
 */
export async function releaseMaturedReferralCommissions(now = new Date()): Promise<number> {
  const candidates = await db
    .select({
      id: referralCommissions.id,
    })
    .from(referralCommissions)
    .innerJoin(invoices, eq(referralCommissions.invoiceId, invoices.id))
    .where(
      and(
        eq(referralCommissions.status, "held"),
        lte(referralCommissions.holdUntilAt, now),
        eq(invoices.status, "paid")
      )
    );

  if (candidates.length === 0) {
    return 0;
  }

  const ids = candidates.map((c) => c.id);
  const updated = await db
    .update(referralCommissions)
    .set({ status: "payable" })
    .where(
      and(
        inArray(referralCommissions.id, ids),
        eq(referralCommissions.status, "held")
      )
    )
    .returning({ id: referralCommissions.id });

  return updated.length;
}
