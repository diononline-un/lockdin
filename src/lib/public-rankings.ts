import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db";
import {
  makeUpCredits,
  mirrorSnapshots,
  pactMembers,
  pacts,
  users,
  weeklyEvaluations,
} from "../db/schema";
import { isPublicShamePhotosEnabled } from "./config";

export interface SoloLeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatarInitials: string;
  finalizedWeeks: number;
  completedWorkouts: number;
  targetWorkouts: number;
  completionPct: number;
  expiredPenaltyUnits: number;
}

export async function loadSoloLeaderboard(limit = 50): Promise<SoloLeaderboardEntry[]> {
  const optedInUsers = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      avatarInitials: users.avatarInitials,
    })
    .from(users)
    .where(
      and(
        eq(users.publicLeaderboardOptIn, true),
        isNotNull(users.age18ConfirmedAt),
        isNull(users.deletedAt)
      )
    );

  if (optedInUsers.length === 0) return [];

  const userIds = optedInUsers.map((u) => u.id);
  const [evalRows, expiredRows] = await Promise.all([
    db
      .select({
        userId: weeklyEvaluations.userId,
        targetWorkouts: weeklyEvaluations.targetWorkouts,
        completedUnits: weeklyEvaluations.completedUnits,
      })
      .from(weeklyEvaluations)
      .where(inArray(weeklyEvaluations.userId, userIds)),
    db
      .select({
        userId: makeUpCredits.userId,
        creditUnits: makeUpCredits.creditUnits,
      })
      .from(makeUpCredits)
      .where(
        and(
          inArray(makeUpCredits.userId, userIds),
          eq(makeUpCredits.status, "expired_penalty")
        )
      ),
  ]);

  const evalsByUser = new Map<string, typeof evalRows>();
  for (const row of evalRows) {
    const arr = evalsByUser.get(row.userId) ?? [];
    arr.push(row);
    evalsByUser.set(row.userId, arr);
  }

  const expiredByUser = new Map<string, number>();
  for (const row of expiredRows) {
    expiredByUser.set(row.userId, (expiredByUser.get(row.userId) ?? 0) + row.creditUnits);
  }

  const entries: SoloLeaderboardEntry[] = optedInUsers.map((u) => {
    const rows = evalsByUser.get(u.id) ?? [];
    const targetUnits = rows.reduce((sum, r) => sum + r.targetWorkouts * 2, 0);
    const completedUnits = rows.reduce((sum, r) => sum + r.completedUnits, 0);
    const completionPct =
      targetUnits > 0 ? Math.min(100, Math.round((completedUnits * 100) / targetUnits)) : 0;

    return {
      rank: 0,
      userId: u.id,
      displayName: u.displayName,
      avatarInitials: u.avatarInitials,
      finalizedWeeks: rows.length,
      completedWorkouts: Math.floor(completedUnits / 2),
      targetWorkouts: Math.round(targetUnits / 2),
      completionPct,
      expiredPenaltyUnits: expiredByUser.get(u.id) ?? 0,
    };
  });

  entries.sort(
    (a, b) =>
      b.completionPct - a.completionPct ||
      b.completedWorkouts - a.completedWorkouts ||
      a.expiredPenaltyUnits - b.expiredPenaltyUnits ||
      a.displayName.localeCompare(b.displayName)
  );

  return entries.slice(0, Math.max(1, limit)).map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}

export interface TeamLeaderboardEntry {
  rank: number;
  pactId: string;
  title: string;
  memberCount: number;
  finalizedWeeks: number;
  completionPct: number;
  completedWorkouts: number;
  targetWorkouts: number;
}

/**
 * Loads public Team Leaderboard strictly for pacts with `teamLeaderboardOptIn === true`
 * AND unanimous member `teamLeaderboardConsent === true` ([M-04]).
 */
export async function loadTeamLeaderboard(limit = 50): Promise<TeamLeaderboardEntry[]> {
  const candidatePacts = await db
    .select({
      id: pacts.id,
      title: pacts.title,
    })
    .from(pacts)
    .where(eq(pacts.teamLeaderboardOptIn, true));

  if (candidatePacts.length === 0) return [];

  const pactIds = candidatePacts.map((p) => p.id);
  const [memberRows, evalRows] = await Promise.all([
    db
      .select({
        pactId: pactMembers.pactId,
        status: pactMembers.status,
        teamLeaderboardConsent: pactMembers.teamLeaderboardConsent,
      })
      .from(pactMembers)
      .where(inArray(pactMembers.pactId, pactIds)),
    db
      .select({
        pactId: weeklyEvaluations.pactId,
        weekIndex: weeklyEvaluations.weekIndex,
        targetWorkouts: weeklyEvaluations.targetWorkouts,
        completedUnits: weeklyEvaluations.completedUnits,
      })
      .from(weeklyEvaluations)
      .where(inArray(weeklyEvaluations.pactId, pactIds)),
  ]);

  const membersByPact = new Map<string, typeof memberRows>();
  for (const m of memberRows) {
    if (m.status === "withdrawn") continue;
    const arr = membersByPact.get(m.pactId) ?? [];
    arr.push(m);
    membersByPact.set(m.pactId, arr);
  }

  const evalsByPact = new Map<string, typeof evalRows>();
  for (const e of evalRows) {
    const arr = evalsByPact.get(e.pactId) ?? [];
    arr.push(e);
    evalsByPact.set(e.pactId, arr);
  }

  const entries: TeamLeaderboardEntry[] = [];

  for (const pact of candidatePacts) {
    const activeMembers = membersByPact.get(pact.id) ?? [];
    if (activeMembers.length === 0) continue;

    // CRITICAL [M-04]: Require 100% unanimous member consent before exposing team pact.
    const unanimous = activeMembers.every((m) => m.teamLeaderboardConsent === true);
    if (!unanimous) continue;

    const pEvals = evalsByPact.get(pact.id) ?? [];
    const targetUnits = pEvals.reduce((sum, e) => sum + e.targetWorkouts * 2, 0);
    const completedUnits = pEvals.reduce((sum, e) => sum + e.completedUnits, 0);
    const distinctWeeks = new Set(pEvals.map((e) => e.weekIndex)).size;
    const completionPct =
      targetUnits > 0 ? Math.min(100, Math.round((completedUnits * 100) / targetUnits)) : 0;

    entries.push({
      rank: 0,
      pactId: pact.id,
      title: pact.title,
      memberCount: activeMembers.length,
      finalizedWeeks: distinctWeeks,
      completionPct,
      completedWorkouts: Math.floor(completedUnits / 2),
      targetWorkouts: Math.round(targetUnits / 2),
    });
  }

  entries.sort(
    (a, b) =>
      b.completionPct - a.completionPct ||
      b.completedWorkouts - a.completedWorkouts ||
      a.title.localeCompare(b.title)
  );

  return entries.slice(0, Math.max(1, limit)).map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}

export type ShameStatus = "LOCKED_IN" | "SHAKY" | "BROKEN";

export interface WallOfShameEntry {
  userId: string;
  displayName: string;
  avatarInitials: string;
  status: ShameStatus;
  finalizedWeeks: number;
  unrecoveredPenalties: number;
  openMakeUpUnits: number;
  completionPct: number;
  publicPhotoUrl: string | null;
  publicSnapshotId: string | null;
}

/**
 * Loads public Wall of Shame strictly respecting H-04 invariants:
 * - Status derives ONLY from finalized `weeklyEvaluations` + `makeUpCredits`
 *   (accounting for approved freezes, sick credits, FLEX, and Make-Up Bank!).
 * - Excludes minors (`age18ConfirmedAt IS NULL`), opted-out users, and deleted accounts.
 * - Attaches a public photo URL ONLY when ALL 6 consent/flag/moderation gates pass,
 *   including `moderationStatus === "ok"` (instant auto-hide on first report!).
 */
export async function loadWallOfShame(limit = 50): Promise<WallOfShameEntry[]> {
  const photosGloballyEnabled = isPublicShamePhotosEnabled();

  const optedInUsers = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      avatarInitials: users.avatarInitials,
      publicShamePhotosOptIn: users.publicShamePhotosOptIn,
      art9ConsentAt: users.art9ConsentAt,
      art9ConsentRevokedAt: users.art9ConsentRevokedAt,
    })
    .from(users)
    .where(
      and(
        eq(users.publicShameOptIn, true),
        isNotNull(users.age18ConfirmedAt),
        isNull(users.deletedAt)
      )
    );

  if (optedInUsers.length === 0) return [];

  const userIds = optedInUsers.map((u) => u.id);

  const [evalRows, makeUpRows, memberRows, snapshotRows] = await Promise.all([
    db
      .select({
        userId: weeklyEvaluations.userId,
        weekIndex: weeklyEvaluations.weekIndex,
        targetWorkouts: weeklyEvaluations.targetWorkouts,
        completedUnits: weeklyEvaluations.completedUnits,
        penaltyCents: weeklyEvaluations.penaltyCents,
        finalizedAt: weeklyEvaluations.finalizedAt,
      })
      .from(weeklyEvaluations)
      .where(inArray(weeklyEvaluations.userId, userIds))
      .orderBy(desc(weeklyEvaluations.finalizedAt)),
    db
      .select({
        userId: makeUpCredits.userId,
        creditUnits: makeUpCredits.creditUnits,
        status: makeUpCredits.status,
      })
      .from(makeUpCredits)
      .where(inArray(makeUpCredits.userId, userIds)),
    db
      .select({
        userId: pactMembers.userId,
        status: pactMembers.status,
      })
      .from(pactMembers)
      .where(inArray(pactMembers.userId, userIds)),
    photosGloballyEnabled
      ? db
          .select({
            id: mirrorSnapshots.id,
            userId: mirrorSnapshots.userId,
            isPublicShame: mirrorSnapshots.isPublicShame,
            moderationStatus: mirrorSnapshots.moderationStatus,
            createdAt: mirrorSnapshots.createdAt,
          })
          .from(mirrorSnapshots)
          .where(
            and(
              inArray(mirrorSnapshots.userId, userIds),
              eq(mirrorSnapshots.isPublicShame, true),
              eq(mirrorSnapshots.moderationStatus, "ok")
            )
          )
          .orderBy(desc(mirrorSnapshots.createdAt))
      : Promise.resolve([]),
  ]);

  const evalsByUser = new Map<string, typeof evalRows>();
  for (const row of evalRows) {
    const arr = evalsByUser.get(row.userId) ?? [];
    arr.push(row);
    evalsByUser.set(row.userId, arr);
  }

  const makeUpsByUser = new Map<string, typeof makeUpRows>();
  for (const row of makeUpRows) {
    const arr = makeUpsByUser.get(row.userId) ?? [];
    arr.push(row);
    makeUpsByUser.set(row.userId, arr);
  }

  const defaultedUsers = new Set(
    memberRows.filter((m) => m.status === "defaulted").map((m) => m.userId)
  );

  const latestSafeSnapshotByUser = new Map<string, string>();
  for (const snap of snapshotRows) {
    if (!latestSafeSnapshotByUser.has(snap.userId)) {
      latestSafeSnapshotByUser.set(snap.userId, snap.id);
    }
  }

  const entries: WallOfShameEntry[] = optedInUsers.map((u) => {
    const uEvals = evalsByUser.get(u.id) ?? [];
    const uMakeUps = makeUpsByUser.get(u.id) ?? [];

    const targetUnits = uEvals.reduce((sum, e) => sum + e.targetWorkouts * 2, 0);
    const completedUnits = uEvals.reduce((sum, e) => sum + e.completedUnits, 0);
    const completionPct =
      targetUnits > 0 ? Math.min(100, Math.round((completedUnits * 100) / targetUnits)) : 100;

    const immediatePenaltyCount = uEvals.filter((e) => e.penaltyCents > 0).length;
    const recentTwoPenaltyCount = uEvals
      .slice(0, 2)
      .filter((e) => e.penaltyCents > 0).length;
    const expiredUnits = uMakeUps
      .filter((m) => m.status === "expired_penalty")
      .reduce((sum, m) => sum + m.creditUnits, 0);
    const openMakeUpUnits = uMakeUps
      .filter((m) => m.status === "open")
      .reduce((sum, m) => sum + m.creditUnits, 0);

    const unrecoveredPenalties = immediatePenaltyCount + Math.ceil(expiredUnits / 2);

    let status: ShameStatus = "LOCKED_IN";
    if (defaultedUsers.has(u.id) || recentTwoPenaltyCount > 0 || expiredUnits >= 2) {
      status = "BROKEN";
    } else if (unrecoveredPenalties > 0 || openMakeUpUnits > 0) {
      status = "SHAKY";
    }

    const canShowPhoto =
      photosGloballyEnabled &&
      u.publicShamePhotosOptIn &&
      u.art9ConsentAt !== null &&
      u.art9ConsentRevokedAt === null;

    const safeSnapId = canShowPhoto ? latestSafeSnapshotByUser.get(u.id) : undefined;

    return {
      userId: u.id,
      displayName: u.displayName,
      avatarInitials: u.avatarInitials,
      status,
      finalizedWeeks: uEvals.length,
      unrecoveredPenalties,
      openMakeUpUnits,
      completionPct,
      publicPhotoUrl: safeSnapId ? `/api/public/shame-media/${safeSnapId}` : null,
      publicSnapshotId: safeSnapId ?? null,
    };
  });

  const severityOrder: Record<ShameStatus, number> = {
    BROKEN: 0,
    SHAKY: 1,
    LOCKED_IN: 2,
  };

  entries.sort(
    (a, b) =>
      severityOrder[a.status] - severityOrder[b.status] ||
      b.unrecoveredPenalties - a.unrecoveredPenalties ||
      a.completionPct - b.completionPct ||
      a.displayName.localeCompare(b.displayName)
  );

  return entries.slice(0, Math.max(1, limit));
}
