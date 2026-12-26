import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "../db";
import {
  activityEvents,
  ezSettlements,
  freezeRequests,
  ledgerEntries,
  makeUpCredits,
  mirrorSnapshots,
  pactMembers,
  pacts,
  users,
  weeklyEvaluations,
  workouts,
  type ActivityPayload,
  type FreezeRequest,
  type MemberStatus,
} from "../db/schema";
import { getCurrentWeekIndex } from "./engine/evaluator";
import {
  calculatePactSettlement,
  type MemberSettlementSummary,
  type PactSettlementResult,
} from "./engine/payout";

export interface WarRoomSettlementMember
  extends Omit<MemberSettlementSummary, "unusedSickCredits" | "healthBonusWeightPct"> {
  /** Masked to `null` for peers so Art. 9 `sick_credit` vs `flex` cannot be deduced (RT-K01). */
  unusedSickCredits: number | null;
  healthBonusWeightPct: number | null;
}

export interface WarRoomSettlementResult
  extends Omit<PactSettlementResult, "members"> {
  members: WarRoomSettlementMember[];
}

export interface SanitizedFreezeView {
  id: string;
  userId: string;
  /** Masked to `"pause"` for peers whenever original type is `flex` or `sick_credit` (Art. 9 GDPR [H-03]). */
  type: FreezeRequest["type"] | "pause";
  displayType: FreezeRequest["type"] | "pause";
  weekIndex: number;
  durationWeeks: number;
  reason: string | null;
  status: FreezeRequest["status"];
  isOwn: boolean;
  createdAt: string;
}

/**
 * CRITICAL [H-03] Art. 9 GDPR Privacy Mask:
 * For any peer viewer (`freeze.userId !== viewerUserId`), `flex` and `sick_credit`
 * MUST serialize to 100% identical neutral objects (`type: "pause"`, `displayType: "pause"`,
 * `reason: "PAUSE / FLEX"`).
 */
export function sanitizeFreezeForViewer(
  freeze: FreezeRequest,
  viewerUserId: string
): SanitizedFreezeView {
  const isOwn = freeze.userId === viewerUserId;
  if (!isOwn && (freeze.type === "flex" || freeze.type === "sick_credit")) {
    return {
      id: freeze.id,
      userId: freeze.userId,
      type: "pause",
      displayType: "pause",
      weekIndex: freeze.weekIndex,
      durationWeeks: freeze.durationWeeks,
      reason: "PAUSE / FLEX",
      status: freeze.status,
      isOwn: false,
      createdAt: freeze.createdAt.toISOString(),
    };
  }

  return {
    id: freeze.id,
    userId: freeze.userId,
    type: freeze.type,
    displayType: freeze.type,
    weekIndex: freeze.weekIndex,
    durationWeeks: freeze.durationWeeks,
    reason: !isOwn && freeze.type === "medical_hold" ? "Approved Pause" : freeze.reason ?? null,
    status: freeze.status,
    isOwn,
    createdAt: freeze.createdAt.toISOString(),
  };
}

function sanitizeActivityPayload(
  eventType: string,
  payload: ActivityPayload | null,
  actorUserId: string | null,
  viewerUserId: string
): ActivityPayload | null {
  if (!payload) return null;
  const copy: ActivityPayload = { ...payload };

  // Never expose EZ-Mode settlement decline reasons in the shared activity feed ([H-03]).
  delete copy.declineReason;
  delete copy.decline_reason;

  // Mask flex / sick_credit distinctions in shared activity events for peers ([H-03]).
  if (actorUserId !== viewerUserId) {
    if (
      eventType.includes("freeze") ||
      eventType.includes("flex") ||
      eventType.includes("sick")
    ) {
      if (copy.freezeType === "flex" || copy.freezeType === "sick_credit") {
        copy.freezeType = "pause";
        copy.message = "PAUSE / FLEX";
      }
      if (copy.type === "flex" || copy.type === "sick_credit") {
        copy.type = "pause";
        copy.message = "PAUSE / FLEX";
      }
    }
  }

  return copy;
}

export interface PactWarRoomView {
  pact: {
    id: string;
    creatorId: string;
    title: string;
    presetId: string;
    stakeMode: string;
    payoutRule: string;
    status: string;
    durationWeeks: number;
    workoutsPerWeek: number;
    penaltyCents: number;
    currency: string;
    startDate: string;
    rulesJson: typeof pacts.$inferSelect.rulesJson;
    rulesHash: string;
    inviteCode: string;
    teamLeaderboardOptIn: boolean;
    teamLeaderboardUnanimous: boolean;
    currentWeekIndex: number;
    startedAt: string | null;
    completedAt: string | null;
  };
  viewerMember: {
    userId: string;
    role: string;
    status: MemberStatus;
    targetWorkoutsPerWeek: number;
    signedAt: string | null;
    limPaymentReady: boolean;
    teamLeaderboardConsent: boolean;
  };
  members: Array<{
    userId: string;
    displayName: string;
    avatarInitials: string;
    role: string;
    status: MemberStatus;
    targetWorkoutsPerWeek: number;
    signedAt: string | null;
    limPaymentReady: boolean;
    freezesUsed: number;
    day1MirrorUploaded: boolean;
    teamLeaderboardConsent: boolean;
    paypalMeHandle: string | null;
  }>;
  workouts: Array<{
    id: string;
    userId: string;
    weekIndex: number;
    localDate: string;
    performedAt: string;
    source: string;
    workoutCategory: string;
    creditUnits: number;
    title: string;
    note: string | null;
    durationMinutes: number;
    hasPhoto: boolean;
    metricsJson: typeof workouts.$inferSelect.metricsJson;
    status: string;
    lateGraceProof: boolean;
  }>;
  freezes: SanitizedFreezeView[];
  evaluations: Array<{
    userId: string;
    weekIndex: number;
    targetWorkouts: number;
    completedWorkouts: number;
    completedUnits: number;
    missedWorkouts: number;
    missedUnits: number;
    penaltyCents: number;
    /** Unified pause flag so peers cannot differentiate flex from sick_credit ([H-03]). */
    pauseApplied: boolean;
    finalizedAt: string;
  }>;
  makeUpCredits: Array<{
    id: string;
    userId: string;
    sourceWeekIndex: number;
    expiresAfterWeekIndex: number;
    creditUnits: number;
    status: string;
  }>;
  ezSettlements: Array<{
    id: string;
    fromUserId: string;
    toUserId: string;
    amountCents: number;
    currency: string;
    status: string;
    declineReason: string | null;
    confirmedAt: string | null;
    createdAt: string;
  }>;
  mirrorSnapshots: Array<{
    id: string;
    userId: string;
    checkpointType: string;
    monthNumber: number;
    isPublicShame: boolean;
    moderationStatus: string;
    createdAt: string;
  }>;
  activity: Array<{
    id: string;
    userId: string | null;
    eventType: string;
    payloadJson: ActivityPayload | null;
    createdAt: string;
  }>;
  settlement: WarRoomSettlementResult;
  monthlyRecap: {
    blockNumber: number;
    startWeekIndex: number;
    endWeekIndex: number;
    viewerCompletionPct: number;
    viewerCompletedWorkouts: number;
    viewerTargetWorkouts: number;
    viewerRank: number;
    totalRankedMembers: number;
    whatsappShareText: string;
  };
}

export async function loadPactWarRoom(
  pactId: string,
  viewerUserId: string
): Promise<PactWarRoomView | null> {
  const pactRows = await db.select().from(pacts).where(eq(pacts.id, pactId)).limit(1);
  if (pactRows.length === 0) return null;
  const pact = pactRows[0];

  const memberRows = await db
    .select({
      member: pactMembers,
      user: {
        id: users.id,
        displayName: users.displayName,
        avatarInitials: users.avatarInitials,
        paypalMeHandle: users.paypalMeHandle,
      },
    })
    .from(pactMembers)
    .innerJoin(users, eq(pactMembers.userId, users.id))
    .where(eq(pactMembers.pactId, pactId))
    .orderBy(asc(pactMembers.createdAt));

  const viewerRow = memberRows.find((r) => r.member.userId === viewerUserId);
  if (!viewerRow || viewerRow.member.status === "withdrawn") return null;

  const [
    workoutRows,
    freezeRows,
    evalRows,
    makeUpRows,
    ledgerRows,
    ezRows,
    mirrorRows,
    eventRows,
  ] = await Promise.all([
    db
      .select()
      .from(workouts)
      .where(eq(workouts.pactId, pactId))
      .orderBy(desc(workouts.performedAt)),
    db
      .select()
      .from(freezeRequests)
      .where(eq(freezeRequests.pactId, pactId))
      .orderBy(desc(freezeRequests.createdAt)),
    db
      .select()
      .from(weeklyEvaluations)
      .where(eq(weeklyEvaluations.pactId, pactId))
      .orderBy(asc(weeklyEvaluations.weekIndex)),
    db
      .select()
      .from(makeUpCredits)
      .where(eq(makeUpCredits.pactId, pactId))
      .orderBy(asc(makeUpCredits.sourceWeekIndex)),
    db.select().from(ledgerEntries).where(eq(ledgerEntries.pactId, pactId)),
    db
      .select()
      .from(ezSettlements)
      .where(eq(ezSettlements.pactId, pactId))
      .orderBy(desc(ezSettlements.createdAt)),
    db
      .select()
      .from(mirrorSnapshots)
      .where(eq(mirrorSnapshots.pactId, pactId))
      .orderBy(asc(mirrorSnapshots.monthNumber)),
    db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.pactId, pactId))
      .orderBy(desc(activityEvents.createdAt))
      .limit(80),
  ]);

  const volumeByUserKg: Record<string, number> = {};
  for (const w of workoutRows) {
    if (w.status === "verified" && typeof w.metricsJson?.totalVolumeKg === "number") {
      volumeByUserKg[w.userId] = (volumeByUserKg[w.userId] ?? 0) + w.metricsJson.totalVolumeKg;
    }
  }

  const settlement = calculatePactSettlement({
    pact,
    members: memberRows.map((r) => r.member),
    evaluations: evalRows,
    makeUpSlots: makeUpRows,
    ledgerEntries: ledgerRows,
    ezSettlements: ezRows,
    volumeByUserKg,
  });

  // CRITICAL [RT-K01]: Mask peer sick-credit metrics so Art. 9 sick_credit vs flex cannot be deduced.
  const sanitizedSettlement: WarRoomSettlementResult = {
    ...settlement,
    members: settlement.members.map((m) =>
      m.userId === viewerUserId
        ? m
        : {
            ...m,
            unusedSickCredits: null,
            healthBonusWeightPct: null,
          }
    ),
  };

  const nonWithdrawnMembers = memberRows.filter((r) => r.member.status !== "withdrawn");
  // CRITICAL [M-04]: Unanimous consent required for public team leaderboard visibility.
  const teamLeaderboardUnanimous =
    nonWithdrawnMembers.length > 0 &&
    nonWithdrawnMembers.every((r) => r.member.teamLeaderboardConsent === true);

  const currentWeekIndex = Math.max(
    0,
    Math.min(Math.max(0, pact.durationWeeks - 1), getCurrentWeekIndex(pact.startDate))
  );

  // 4-week Monthly Recap block calculations.
  const blockIndex = Math.floor(currentWeekIndex / 4);
  const startWeekIndex = blockIndex * 4;
  const endWeekIndex = Math.min(pact.durationWeeks - 1, startWeekIndex + 3);

  const blockScores = nonWithdrawnMembers.map((r) => {
    const memberEvals = evalRows.filter(
      (e) =>
        e.userId === r.member.userId &&
        e.weekIndex >= startWeekIndex &&
        e.weekIndex <= endWeekIndex
    );
    const targetUnits = memberEvals.reduce((sum, e) => sum + e.targetWorkouts * 2, 0);
    const completedUnits = memberEvals.reduce((sum, e) => sum + e.completedUnits, 0);
    const pct =
      targetUnits > 0 ? Math.min(100, Math.round((completedUnits * 100) / targetUnits)) : 100;
    return {
      userId: r.member.userId,
      pct,
      completedWorkouts: Math.floor(completedUnits / 2),
      targetWorkouts: Math.round(targetUnits / 2),
    };
  });

  blockScores.sort((a, b) => b.pct - a.pct || a.userId.localeCompare(b.userId));
  const viewerScoreIndex = blockScores.findIndex((s) => s.userId === viewerUserId);
  const viewerScore =
    viewerScoreIndex >= 0
      ? blockScores[viewerScoreIndex]
      : { pct: 0, completedWorkouts: 0, targetWorkouts: 0 };

  const whatsappShareText = `LOCKDIN ${pact.title} — Block ${blockIndex + 1}: ${viewerScore.pct}% (${viewerScore.completedWorkouts}/${viewerScore.targetWorkouts} workouts), Rank #${viewerScoreIndex >= 0 ? viewerScoreIndex + 1 : 1}/${Math.max(1, blockScores.length)}. Show up. Or pay the pot.`;

  return {
    pact: {
      id: pact.id,
      creatorId: pact.creatorId,
      title: pact.title,
      presetId: pact.presetId,
      stakeMode: pact.stakeMode,
      payoutRule: pact.payoutRule,
      status: pact.status,
      durationWeeks: pact.durationWeeks,
      workoutsPerWeek: pact.workoutsPerWeek,
      penaltyCents: pact.penaltyCents,
      currency: pact.currency,
      startDate: pact.startDate,
      rulesJson: pact.rulesJson,
      rulesHash: pact.rulesHash,
      inviteCode: pact.inviteCode,
      teamLeaderboardOptIn: pact.teamLeaderboardOptIn,
      teamLeaderboardUnanimous,
      currentWeekIndex,
      startedAt: pact.startedAt ? pact.startedAt.toISOString() : null,
      completedAt: pact.completedAt ? pact.completedAt.toISOString() : null,
    },
    viewerMember: {
      userId: viewerRow.member.userId,
      role: viewerRow.member.role,
      status: viewerRow.member.status,
      targetWorkoutsPerWeek: viewerRow.member.targetWorkoutsPerWeek,
      signedAt: viewerRow.member.signedAt ? viewerRow.member.signedAt.toISOString() : null,
      limPaymentReady: viewerRow.member.limPaymentReady,
      teamLeaderboardConsent: viewerRow.member.teamLeaderboardConsent,
    },
    members: memberRows.map((r) => ({
      userId: r.member.userId,
      displayName: r.user.displayName,
      avatarInitials: r.user.avatarInitials,
      role: r.member.role,
      status: r.member.status,
      targetWorkoutsPerWeek: r.member.targetWorkoutsPerWeek,
      signedAt: r.member.signedAt ? r.member.signedAt.toISOString() : null,
      limPaymentReady: r.member.limPaymentReady,
      freezesUsed: r.member.freezesUsed,
      day1MirrorUploaded: r.member.day1MirrorUploaded,
      teamLeaderboardConsent: r.member.teamLeaderboardConsent,
      paypalMeHandle: r.user.paypalMeHandle ?? null,
    })),
    workouts: workoutRows.map((w) => ({
      id: w.id,
      userId: w.userId,
      weekIndex: w.weekIndex,
      localDate: w.localDate,
      performedAt: w.performedAt.toISOString(),
      source: w.source,
      workoutCategory: w.workoutCategory,
      creditUnits: w.creditUnits,
      title: w.title,
      note: w.note ?? null,
      durationMinutes: w.durationMinutes,
      hasPhoto: Boolean(w.photoStorageKey),
      metricsJson: w.metricsJson ?? null,
      status: w.status,
      lateGraceProof: w.lateGraceProof,
    })),
    freezes: freezeRows.map((f) => sanitizeFreezeForViewer(f, viewerUserId)),
    evaluations: evalRows.map((e) => ({
      userId: e.userId,
      weekIndex: e.weekIndex,
      targetWorkouts: e.targetWorkouts,
      completedWorkouts: e.completedWorkouts,
      completedUnits: e.completedUnits,
      missedWorkouts: e.missedWorkouts,
      missedUnits: e.missedUnits,
      penaltyCents: e.penaltyCents,
      pauseApplied: e.freezeApplied || e.flexApplied,
      finalizedAt: e.finalizedAt.toISOString(),
    })),
    makeUpCredits: makeUpRows.map((m) => ({
      id: m.id,
      userId: m.userId,
      sourceWeekIndex: m.sourceWeekIndex,
      expiresAfterWeekIndex: m.expiresAfterWeekIndex,
      creditUnits: m.creditUnits,
      status: m.status,
    })),
    ezSettlements: ezRows.map((s) => ({
      id: s.id,
      fromUserId: s.fromUserId,
      toUserId: s.toUserId,
      amountCents: s.amountCents,
      currency: s.currency,
      status: s.status,
      // CRITICAL [H-03]: `declineReason` is strictly private to sender/recipient.
      declineReason:
        s.fromUserId === viewerUserId || s.toUserId === viewerUserId
          ? s.declineReason ?? null
          : null,
      confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
    })),
    mirrorSnapshots: mirrorRows.map((m) => ({
      id: m.id,
      userId: m.userId,
      checkpointType: m.checkpointType,
      monthNumber: m.monthNumber,
      isPublicShame: m.isPublicShame,
      moderationStatus: m.moderationStatus,
      createdAt: m.createdAt.toISOString(),
    })),
    activity: eventRows.map((e) => ({
      id: e.id,
      userId: e.userId ?? null,
      eventType:
        e.userId !== viewerUserId &&
        (e.eventType.includes("sick") || e.eventType.includes("flex"))
          ? "pause_updated"
          : e.eventType,
      payloadJson: sanitizeActivityPayload(
        e.eventType,
        e.payloadJson ?? null,
        e.userId ?? null,
        viewerUserId
      ),
      createdAt: e.createdAt.toISOString(),
    })),
    settlement: sanitizedSettlement,
    monthlyRecap: {
      blockNumber: blockIndex + 1,
      startWeekIndex,
      endWeekIndex,
      viewerCompletionPct: viewerScore.pct,
      viewerCompletedWorkouts: viewerScore.completedWorkouts,
      viewerTargetWorkouts: viewerScore.targetWorkouts,
      viewerRank: viewerScoreIndex >= 0 ? viewerScoreIndex + 1 : 1,
      totalRankedMembers: Math.max(1, blockScores.length),
      whatsappShareText,
    },
  };
}
