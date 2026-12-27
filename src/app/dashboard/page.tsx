import React from "react";
import { redirect } from "next/navigation";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  ledgerEntries,
  pactMembers,
  pacts,
  weeklyEvaluations,
  workouts,
} from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { isHostedMode } from "@/lib/config";
import { getCurrentWeekIndex } from "@/lib/engine/evaluator";
import { computeRealizedPotCents } from "@/lib/engine/lim-billing";
import { AppShell } from "@/components/AppShell";
import { DashboardClient, type DashboardPactItem } from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/dashboard");
  }

  const memberships = await db
    .select({
      member: pactMembers,
      pact: pacts,
    })
    .from(pactMembers)
    .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
    .where(eq(pactMembers.userId, user.id));

  const pactIds = memberships.map((m) => m.pact.id);
  let memberCountMap = new Map<string, number>();
  let ledgerByPact = new Map<string, Array<typeof ledgerEntries.$inferSelect>>();
  let evalsByPact = new Map<string, Array<typeof weeklyEvaluations.$inferSelect>>();
  let userWorkoutsByPact = new Map<string, Array<typeof workouts.$inferSelect>>();
  let hasGlobalGraceAlert = false;
  let totalLoggedWorkouts = 0;

  if (pactIds.length > 0) {
    const [countRows, ledgerRows, evalRows, workoutRows] = await Promise.all([
      db
        .select({
          pactId: pactMembers.pactId,
          count: sql<number>`count(*)::int`,
        })
        .from(pactMembers)
        .where(inArray(pactMembers.pactId, pactIds))
        .groupBy(pactMembers.pactId),
      db.select().from(ledgerEntries).where(inArray(ledgerEntries.pactId, pactIds)),
      db.select().from(weeklyEvaluations).where(inArray(weeklyEvaluations.pactId, pactIds)),
      db
        .select()
        .from(workouts)
        .where(inArray(workouts.pactId, pactIds)),
    ]);

    memberCountMap = new Map(countRows.map((r) => [r.pactId, Number(r.count)]));

    for (const row of ledgerRows) {
      const arr = ledgerByPact.get(row.pactId) ?? [];
      arr.push(row);
      ledgerByPact.set(row.pactId, arr);
      if (row.userId === user.id && row.status === "grace_period") {
        hasGlobalGraceAlert = true;
      }
    }

    for (const row of evalRows) {
      const arr = evalsByPact.get(row.pactId) ?? [];
      arr.push(row);
      evalsByPact.set(row.pactId, arr);
    }

    for (const row of workoutRows) {
      if (row.userId !== user.id) continue;
      totalLoggedWorkouts++;
      const arr = userWorkoutsByPact.get(row.pactId) ?? [];
      arr.push(row);
      userWorkoutsByPact.set(row.pactId, arr);
    }
  }

  // Compute current finalized hit streak across user's evaluations
  const userEvals = [...evalsByPact.values()]
    .flat()
    .filter((e) => e.userId === user.id)
    .sort((a, b) => b.finalizedAt.getTime() - a.finalizedAt.getTime());
  let currentStreakWeeks = 0;
  for (const ev of userEvals) {
    if (ev.penaltyCents === 0 && ev.missedUnits === 0) currentStreakWeeks++;
    else break;
  }

  const pactItems: DashboardPactItem[] = memberships.map(({ member, pact }) => {
    const currentWeekIndex = Math.max(
      0,
      Math.min(Math.max(0, pact.durationWeeks - 1), getCurrentWeekIndex(pact.startDate))
    );
    const pWorkouts = userWorkoutsByPact.get(pact.id) ?? [];
    const weekUnits = pWorkouts
      .filter((w) => w.weekIndex === currentWeekIndex && w.status !== "voided")
      .reduce((sum, w) => sum + w.creditUnits, 0);

    const pLedgers = ledgerByPact.get(pact.id) ?? [];
    const pEvals = evalsByPact.get(pact.id) ?? [];
    const potCents =
      pact.stakeMode === "locked_in_mode"
        ? computeRealizedPotCents(pLedgers)
        : pEvals.reduce((sum, e) => sum + e.penaltyCents, 0);

    return {
      id: pact.id,
      title: pact.title,
      presetId: pact.presetId,
      stakeMode: pact.stakeMode,
      status: pact.status,
      durationWeeks: pact.durationWeeks,
      currentWeekIndex,
      penaltyCents: pact.penaltyCents,
      currency: pact.currency,
      startDate: pact.startDate,
      memberCount: memberCountMap.get(pact.id) ?? 1,
      myTargetPerWeek: member.targetWorkoutsPerWeek,
      myCompletedThisWeek: Number((weekUnits / 2).toFixed(1)),
      potCents,
      monthlyCapCents: pact.rulesJson.maxMonthlyPenaltyCents,
      hasGraceAlert: pLedgers.some(
        (l) => l.userId === user.id && l.status === "grace_period"
      ),
    };
  });

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={{
        displayName: user.displayName,
        avatarInitials: user.avatarInitials,
        email: user.email,
      }}
    >
      <DashboardClient
        displayName={user.displayName}
        seasonPassTier={user.seasonPassTier}
        seasonPassExpiresAt={
          user.seasonPassExpiresAt ? user.seasonPassExpiresAt.toISOString() : null
        }
        hasGraceAlert={hasGlobalGraceAlert}
        totalLoggedWorkouts={totalLoggedWorkouts}
        currentStreakWeeks={currentStreakWeeks}
        pacts={pactItems}
      />
    </AppShell>
  );
}
