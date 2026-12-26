import React from "react";
import { isHostedMode } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { loadSoloLeaderboard, loadTeamLeaderboard } from "@/lib/public-rankings";
import { AppShell } from "@/components/AppShell";
import { LeaderboardClient } from "@/components/LeaderboardClient";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {
  let sessionUser = null;
  let soloEntries: Awaited<ReturnType<typeof loadSoloLeaderboard>> = [];
  let teamEntries: Awaited<ReturnType<typeof loadTeamLeaderboard>> = [];

  try {
    sessionUser = await getSessionUser();
  } catch {
    sessionUser = null;
  }

  try {
    [soloEntries, teamEntries] = await Promise.all([
      loadSoloLeaderboard(50),
      loadTeamLeaderboard(50),
    ]);
  } catch {
    soloEntries = [];
    teamEntries = [];
  }

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={
        sessionUser
          ? {
              displayName: sessionUser.displayName,
              avatarInitials: sessionUser.avatarInitials,
              email: sessionUser.email,
            }
          : null
      }
    >
      <LeaderboardClient soloEntries={soloEntries} teamEntries={teamEntries} />
    </AppShell>
  );
}
