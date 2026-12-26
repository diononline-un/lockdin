"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Shield, Trophy, Users } from "lucide-react";
import type { SoloLeaderboardEntry, TeamLeaderboardEntry } from "@/lib/public-rankings";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";

export function LeaderboardClient({
  soloEntries,
  teamEntries,
}: {
  soloEntries: SoloLeaderboardEntry[];
  teamEntries: TeamLeaderboardEntry[];
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"solo" | "team">("solo");

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded bg-[#111317] border border-white/10 font-mono-num text-[10px] font-bold text-[#C8FF00]">
          <Trophy className="w-3.5 h-3.5" />
          <span>{t.brand.name} · OPT-IN</span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F4F6F8]">
          {t.leaderboard.title}
        </h1>
        <p className="text-sm text-[#98A2B3]">{t.leaderboard.subtitle}</p>
      </div>

      <div className="surface-elevated p-4 flex items-start gap-2.5 text-xs text-[#98A2B3]">
        <Shield className="w-4 h-4 text-[#C8FF00] shrink-0 mt-0.5" />
        <span>{t.leaderboard.optInNotice}</span>
      </div>

      <div className="inline-flex self-start rounded-[10px] bg-[#111317] border border-white/10 p-1">
        <button
          type="button"
          onClick={() => setTab("solo")}
          className={cn(
            "inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] text-xs font-semibold cursor-pointer",
            tab === "solo" ? "bg-[#181B21] text-[#C8FF00]" : "text-[#98A2B3] hover:text-[#F4F6F8]"
          )}
        >
          <Trophy className="w-3.5 h-3.5" />
          <span>{t.ui.rankings.soloTab}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("team")}
          className={cn(
            "inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] text-xs font-semibold cursor-pointer",
            tab === "team" ? "bg-[#181B21] text-[#C8FF00]" : "text-[#98A2B3] hover:text-[#F4F6F8]"
          )}
        >
          <Users className="w-3.5 h-3.5" />
          <span>{t.ui.rankings.teamTab}</span>
        </button>
      </div>

      {tab === "solo" ? (
        soloEntries.length === 0 ? (
          <div className="surface-panel p-10 text-center flex flex-col items-center gap-3">
            <Trophy className="w-8 h-8 text-[#98A2B3]" />
            <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
              {t.leaderboard.emptyTitle}
            </h2>
            <p className="text-sm text-[#98A2B3] max-w-md">{t.leaderboard.emptyBody}</p>
            <Link href="/settings" className="btn-ghost text-xs mt-1">
              {t.nav.settings}
            </Link>
          </div>
        ) : (
          <div className="surface-panel overflow-hidden">
            <div className="overflow-x-auto matrix-scroll">
              <table className="w-full text-sm text-left min-w-[540px]">
                <thead>
                  <tr className="border-b border-white/10 font-mono-num text-[10px] uppercase text-[#98A2B3] bg-[#0d0f13]">
                    <th className="py-3 px-4">{t.leaderboard.rankCol}</th>
                    <th className="py-3 px-4">{t.leaderboard.athleteCol}</th>
                    <th className="py-3 px-4 text-right">{t.leaderboard.completionCol}</th>
                    <th className="py-3 px-4 text-right">{t.leaderboard.workoutsCol}</th>
                    <th className="py-3 px-4 text-right">{t.ui.rankings.weeksCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {soloEntries.map((entry) => (
                    <tr key={entry.userId} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-4 font-mono-num font-bold text-[#C8FF00]">
                        #{String(entry.rank).padStart(2, "0")}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <span className="w-7 h-7 rounded-lg bg-[#181B21] border border-white/10 font-mono-num text-[10px] font-bold text-[#F4F6F8] flex items-center justify-center shrink-0">
                            {entry.avatarInitials}
                          </span>
                          <span className="font-semibold text-[#F4F6F8]">{entry.displayName}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-[#C8FF00]">
                        {entry.completionPct}%
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#F4F6F8]">
                        {entry.completedWorkouts}/{entry.targetWorkouts}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#98A2B3]">
                        {entry.finalizedWeeks}W
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : teamEntries.length === 0 ? (
        <div className="surface-panel p-10 text-center flex flex-col items-center gap-3">
          <Users className="w-8 h-8 text-[#98A2B3]" />
          <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
            {t.ui.rankings.noTeamsTitle}
          </h2>
          <p className="text-sm text-[#98A2B3] max-w-md">{t.ui.rankings.noTeamsBody}</p>
        </div>
      ) : (
        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto matrix-scroll">
            <table className="w-full text-sm text-left min-w-[540px]">
              <thead>
                <tr className="border-b border-white/10 font-mono-num text-[10px] uppercase text-[#98A2B3] bg-[#0d0f13]">
                  <th className="py-3 px-4">{t.leaderboard.rankCol}</th>
                  <th className="py-3 px-4">{t.leaderboard.athleteCol}</th>
                  <th className="py-3 px-4 text-right">{t.ui.rankings.membersCol}</th>
                  <th className="py-3 px-4 text-right">{t.leaderboard.completionCol}</th>
                  <th className="py-3 px-4 text-right">{t.leaderboard.workoutsCol}</th>
                  <th className="py-3 px-4 text-right">{t.ui.rankings.weeksCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {teamEntries.map((entry) => (
                  <tr key={entry.pactId} className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-4 font-mono-num font-bold text-[#C8FF00]">
                      #{String(entry.rank).padStart(2, "0")}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-[#F4F6F8]">{entry.title}</td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-[#98A2B3]">
                      {entry.memberCount}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num font-bold text-[#C8FF00]">
                      {entry.completionPct}%
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-[#F4F6F8]">
                      {entry.completedWorkouts}/{entry.targetWorkouts}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-[#98A2B3]">
                      {entry.finalizedWeeks}W
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
