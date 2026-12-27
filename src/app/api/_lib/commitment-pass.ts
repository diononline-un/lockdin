import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  activityEvents,
  commitmentPasses,
  pactMembers,
  pacts,
  type CommitmentPass,
  type CommitmentTier,
  type User,
} from "@/db/schema";
import { generateInviteCode } from "@/lib/crypto";
import {
  COMMITMENT_PASS_DURATION_WEEKS,
  COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
  buildLockedCommitmentPactRules,
  type LockedCommitmentPactRules,
} from "@/lib/engine/commitment-pass";
import { computeRulesHash } from "@/lib/engine/contract";

export type CommitmentPassDbTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const commitmentTierSchema = z.enum(["iron", "titanium", "obsidian"]);
export const commitmentPayoutCadenceSchema = z.enum(["year_end", "monthly_blocks"]);

export const COMMITMENT_PASS_TERM_MS =
  COMMITMENT_PASS_DURATION_WEEKS * 7 * 24 * 60 * 60 * 1000;

export function isCommitmentTier(value: unknown): value is CommitmentTier {
  return value === "iron" || value === "titanium" || value === "obsidian";
}

/**
 * Uses UTC ISO calendar date derived strictly from `startsAt` so the immutable
 * `rulesHash` matches identically across checkout confirmation and delayed MoR webhooks.
 */
export function buildCommitmentPassStartDate(startsAt: Date): string {
  return startsAt.toISOString().slice(0, 10);
}

export function buildCommitmentPassContractSpec(
  tier: CommitmentTier,
  startsAt: Date
): {
  title: string;
  startDate: string;
  rulesJson: LockedCommitmentPactRules;
  rulesHash: string;
} {
  const title = `Commitment Cashback Pass (${tier.toUpperCase()})`;
  const startDate = buildCommitmentPassStartDate(startsAt);
  const rulesJson = buildLockedCommitmentPactRules();
  const rulesHash = computeRulesHash({
    title,
    stakeMode: "ez_mode",
    payoutRule: "charity",
    durationWeeks: COMMITMENT_PASS_DURATION_WEEKS,
    workoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
    penaltyCents: 0,
    currency: "EUR",
    startDate,
    rulesJson,
  });

  return { title, startDate, rulesJson, rulesHash };
}

async function allocateUniqueInviteCode(tx: CommitmentPassDbTx): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateInviteCode(8);
    const existing = await tx
      .select({ id: pacts.id })
      .from(pacts)
      .where(eq(pacts.inviteCode, candidate))
      .limit(1);
    if (existing.length === 0) {
      return candidate;
    }
  }
  throw new Error("Could not allocate unique invite code for commitment pact.");
}

export async function createSoloCommitmentPactTx(
  tx: CommitmentPassDbTx,
  params: {
    user: Pick<User, "id">;
    tier: CommitmentTier;
    startsAt: Date;
    now: Date;
  }
): Promise<{ pact: typeof pacts.$inferSelect; member: typeof pactMembers.$inferSelect; rulesHash: string }> {
  const spec = buildCommitmentPassContractSpec(params.tier, params.startsAt);
  const inviteCode = await allocateUniqueInviteCode(tx);

  const [pact] = await tx
    .insert(pacts)
    .values({
      creatorId: params.user.id,
      title: spec.title,
      presetId: "custom",
      stakeMode: "ez_mode",
      payoutRule: "charity",
      status: "active",
      durationWeeks: COMMITMENT_PASS_DURATION_WEEKS,
      workoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
      penaltyCents: 0,
      currency: "EUR",
      startDate: spec.startDate,
      rulesJson: spec.rulesJson,
      rulesHash: spec.rulesHash,
      inviteCode,
      fundedByGroupPassOwnerId: null,
      teamLeaderboardOptIn: false,
      startedAt: params.now,
    })
    .returning();

  const [member] = await tx
    .insert(pactMembers)
    .values({
      pactId: pact.id,
      userId: params.user.id,
      role: "creator",
      status: "active",
      targetWorkoutsPerWeek: COMMITMENT_PASS_MIN_WORKOUTS_PER_WEEK,
      signedRulesHash: spec.rulesHash,
      signedAt: params.now,
      limPaymentReady: false,
      freezesUsed: 0,
      sickCreditsAllowance: 0,
      sickCreditsUsed: 0,
      day1MirrorUploaded: false,
      teamLeaderboardConsent: false,
      joinedAt: params.now,
    })
    .returning();

  await tx.insert(activityEvents).values({
    pactId: pact.id,
    userId: params.user.id,
    eventType: "pact_created",
    payloadJson: {
      status: "active",
      currency: "EUR",
    },
  });

  return { pact, member, rulesHash: spec.rulesHash };
}

export async function activateCommitmentPassTx(
  tx: CommitmentPassDbTx,
  params: {
    pass: CommitmentPass;
    user: Pick<User, "id">;
    provider: "paddle" | "stripe_managed" | "mock";
    externalPaymentId: string;
    now: Date;
  }
): Promise<{ pass: CommitmentPass; pactId: string }> {
  let pactId = params.pass.pactId;
  if (!pactId) {
    const created = await createSoloCommitmentPactTx(tx, {
      user: params.user,
      tier: params.pass.tier,
      startsAt: params.pass.startsAt,
      now: params.now,
    });
    pactId = created.pact.id;
  }

  const [updatedPass] = await tx
    .update(commitmentPasses)
    .set({
      pactId,
      status: "active",
      provider: params.provider,
      externalPaymentId: params.externalPaymentId,
      updatedAt: params.now,
    })
    .where(eq(commitmentPasses.id, params.pass.id))
    .returning();

  return { pass: updatedPass, pactId };
}

export async function refundCommitmentPassByInvoiceTx(
  tx: CommitmentPassDbTx,
  params: {
    provider: string;
    externalId: string;
    now: Date;
  }
): Promise<void> {
  const updatedPasses = await tx
    .update(commitmentPasses)
    .set({
      status: "refunded",
      updatedAt: params.now,
    })
    .where(
      and(
        eq(commitmentPasses.provider, params.provider),
        eq(commitmentPasses.externalPaymentId, params.externalId)
      )
    )
    .returning({ pactId: commitmentPasses.pactId });

  for (const row of updatedPasses) {
    if (row.pactId) {
      await tx
        .update(pacts)
        .set({ status: "cancelled", updatedAt: params.now })
        .where(and(eq(pacts.id, row.pactId), eq(pacts.status, "active")));
    }
  }
}
