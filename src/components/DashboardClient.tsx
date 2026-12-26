"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Flame,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import type { PactStatus, SeasonPassTier, StakeMode } from "@/db/schema";

export interface DashboardPactItem {
  id: string;
  title: string;
  presetId: string;
  stakeMode: StakeMode;
  status: PactStatus;
  durationWeeks: number;
  currentWeekIndex: number;
  penaltyCents: number;
  currency: string;
  startDate: string;
  memberCount: number;
  myTargetPerWeek: number;
  myCompletedThisWeek: number;
  potCents: number;
  monthlyCapCents: number;
  hasGraceAlert: boolean;
}

export interface DashboardClientProps {
  displayName: string;
  seasonPassTier: SeasonPassTier;
  seasonPassExpiresAt: string | null;
  hasGraceAlert: boolean;
  totalLoggedWorkouts: number;
  currentStreakWeeks: number;
  pacts: DashboardPactItem[];
}

export function DashboardClient({
  displayName,
  seasonPassTier,
  seasonPassExpiresAt,
  hasGraceAlert,
  totalLoggedWorkouts,
  currentStreakWeeks,
  pacts,
}: DashboardClientProps) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const [inviteCode, setInviteCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const activePacts = pacts.filter((p) => p.status === "active" || p.status === "recruiting");
  const archivedPacts = pacts.filter((p) => p.status === "completed" || p.status === "cancelled");

  const thisWeekDone = activePacts.reduce((s, p) => s + p.myCompletedThisWeek, 0);
  const thisWeekTarget = activePacts.reduce(
    (s, p) => s + (p.status === "active" ? p.myTargetPerWeek : 0),
    0
  );
  const totalExposureCap = activePacts
    .filter((p) => p.status === "active" && p.stakeMode === "locked_in_mode")
    .reduce((s, p) => s + p.monthlyCapCents, 0);

  const handleJoinCode = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = inviteCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setJoinError(t.ui.dashboard.joinInvalid);
      return;
    }
    setJoinError(null);
    router.push(`/join/${encodeURIComponent(cleaned)}`);
  };

  const getStatusLabel = (status: PactStatus) => {
    if (status === "recruiting") return t.dashboard.statusRecruiting;
    if (status === "active") return t.dashboard.statusActive;
    if (status === "completed") return t.dashboard.statusCompleted;
    return t.dashboard.statusCancelled;
  };

  const getPassLabel = () => {
    if (seasonPassTier === "group") return t.ui.dashboard.tierGroup;
    if (seasonPassTier === "solo") return t.ui.dashboard.tierSolo;
    return t.ui.dashboard.tierNone;
  };

  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#C8FF00]">
            {displayName}
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F4F6F8]">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-[#98A2B3]">{t.dashboard.subtitle}</p>
        </div>

        <Link href="/pacts/new" className="btn-volt self-start sm:self-auto text-sm">
          <Plus className="w-4 h-4 shrink-0" />
          <span>{t.dashboard.newPactBtn}</span>
        </Link>
      </div>

      {/* Grace alert banner */}
      {hasGraceAlert && (
        <div
          role="alert"
          className="surface-panel p-4 border-[#FF5A1F]/50 bg-[#FF5A1F]/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#FF5A1F] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#FF5A1F]">{t.dashboard.graceAlertTitle}</h2>
              <p className="text-xs text-[#F4F6F8]/90 mt-0.5">{t.dashboard.graceAlertBody}</p>
            </div>
          </div>
          <Link href="/settings#lim" className="btn-danger text-xs shrink-0">
            {t.dashboard.seasonPassManageBtn}
          </Link>
        </div>
      )}

      {/* Telemetry Stats */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[#98A2B3]">
            {t.dashboard.statsActivePacts}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {activePacts.length}
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[#98A2B3]">
            {t.dashboard.statsWeekProgress}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#C8FF00]">
            {thisWeekDone}
            <span className="text-base text-[#98A2B3]">/{thisWeekTarget}</span>
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[#98A2B3] flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 text-[#C8FF00]" />
            {t.dashboard.statsCurrentStreak}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {currentStreakWeeks}W
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[#98A2B3]">
            {t.dashboard.statsPotExposure}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#FF5A1F]">
            {formatMoney(totalExposureCap, "EUR", locale)}
          </span>
        </div>
      </section>

      {/* Season Pass Banner + Quick Join Code */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="surface-panel p-5 lg:col-span-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#181B21] border border-white/10 flex items-center justify-center shrink-0">
              <ShieldCheck
                className={cn(
                  "w-4 h-4",
                  seasonPassTier !== "none" ? "text-[#C8FF00]" : "text-[#98A2B3]"
                )}
              />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-bold text-[#F4F6F8]">
                  {t.dashboard.seasonPassBannerTitle}
                </h2>
                <span
                  className={cn(
                    "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                    seasonPassTier !== "none"
                      ? "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]"
                      : "bg-[#181B21] border-white/10 text-[#98A2B3]"
                  )}
                >
                  {getPassLabel()}
                </span>
              </div>
              <p className="text-xs text-[#98A2B3]">
                {seasonPassTier !== "none" && seasonPassExpiresAt
                  ? `${t.ui.dashboard.expiresOn}: ${formatShortDate(seasonPassExpiresAt, locale)} · ${t.ui.dashboard.totalWorkouts}: ${totalLoggedWorkouts}`
                  : t.dashboard.seasonPassBannerNone}
              </p>
            </div>
          </div>
          <Link href="/settings#season-pass" className="btn-ghost text-xs shrink-0">
            {t.dashboard.seasonPassManageBtn}
          </Link>
        </div>

        <form onSubmit={handleJoinCode} className="surface-panel p-5 flex flex-col gap-2.5">
          <label htmlFor="join-code-input" className="text-xs font-semibold text-[#F4F6F8]">
            {t.dashboard.joinWithCodeLabel}
          </label>
          <div className="flex gap-2">
            <input
              id="join-code-input"
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              placeholder={t.dashboard.joinWithCodePlaceholder}
              className="input-dark font-mono-num uppercase text-xs py-2"
            />
            <button type="submit" className="btn-ghost text-xs px-3.5 shrink-0">
              {t.dashboard.joinBtn}
            </button>
          </div>
          {joinError && <span className="text-[11px] text-[#FF5A1F]">{joinError}</span>}
        </form>
      </section>

      {/* Active & Recruiting Pacts */}
      <section className="flex flex-col gap-4">
        <h2 className="font-display text-xl font-bold text-[#F4F6F8]">
          {t.dashboard.activeSection}
        </h2>

        {activePacts.length === 0 ? (
          <div className="surface-panel p-8 flex flex-col items-center text-center gap-3">
            <Calendar className="w-8 h-8 text-[#98A2B3]" />
            <h3 className="font-display text-lg font-bold text-[#F4F6F8]">
              {t.dashboard.emptyTitle}
            </h3>
            <p className="text-sm text-[#98A2B3] max-w-md">{t.dashboard.emptyBody}</p>
            <Link href="/pacts/new" className="btn-volt text-sm mt-1">
              <Plus className="w-4 h-4" />
              {t.dashboard.newPactBtn}
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activePacts.map((pact) => {
              const hit = pact.myCompletedThisWeek >= pact.myTargetPerWeek;
              return (
                <div
                  key={pact.id}
                  className={cn(
                    "surface-panel p-5 flex flex-col gap-4",
                    pact.hasGraceAlert ? "border-[#FF5A1F]/45" : "border-white/10"
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span
                          className={cn(
                            "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                            pact.status === "active"
                              ? "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]"
                              : "bg-[#181B21] border-white/15 text-[#F4F6F8]"
                          )}
                        >
                          {getStatusLabel(pact.status).toUpperCase()}
                        </span>
                        <span
                          className={cn(
                            "font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded border",
                            pact.stakeMode === "locked_in_mode"
                              ? "bg-[#FF5A1F]/12 border-[#FF5A1F]/35 text-[#FF5A1F]"
                              : "bg-[#181B21] border-white/10 text-[#98A2B3]"
                          )}
                        >
                          {pact.stakeMode === "locked_in_mode"
                            ? t.ui.dashboard.limBadge
                            : t.ui.dashboard.ezBadge}
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#F4F6F8] truncate">
                        {pact.title}
                      </h3>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                        {t.ui.dashboard.potLabel}
                      </span>
                      <span className="font-mono-num text-lg font-bold text-[#FF5A1F]">
                        {formatMoney(pact.potCents, pact.currency, locale)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="surface-elevated p-2.5">
                      <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                        {t.ui.dashboard.weekLabel}
                      </span>
                      <span className="font-mono-num font-bold text-[#F4F6F8]">
                        {Math.min(pact.durationWeeks, pact.currentWeekIndex + 1)}/
                        {pact.durationWeeks}
                      </span>
                    </div>
                    <div className="surface-elevated p-2.5">
                      <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                        {t.ui.dashboard.targetLabel}
                      </span>
                      <span
                        className={cn(
                          "font-mono-num font-bold flex items-center gap-1",
                          hit ? "text-[#C8FF00]" : "text-[#F4F6F8]"
                        )}
                      >
                        {hit && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                        {pact.myCompletedThisWeek}/{pact.myTargetPerWeek}
                      </span>
                    </div>
                    <div className="surface-elevated p-2.5">
                      <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                        <Users className="w-3 h-3 inline mr-1" />
                        {t.ui.dashboard.membersCount}
                      </span>
                      <span className="font-mono-num font-bold text-[#F4F6F8]">
                        {pact.memberCount}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      href={`/pacts/${pact.id}`}
                      className="btn-volt text-xs py-2 px-4 flex-1"
                    >
                      <span>{t.dashboard.openWarRoom}</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </Link>
                    {pact.status === "active" && (
                      <Link
                        href={`/pacts/${pact.id}?checkin=1`}
                        className="btn-ghost text-xs py-2 px-3.5"
                      >
                        {t.ui.dashboard.quickCheckIn}
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Completed & Archived */}
      {archivedPacts.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-bold text-[#98A2B3]">
            {t.dashboard.completedSection}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {archivedPacts.map((pact) => (
              <Link
                key={pact.id}
                href={`/pacts/${pact.id}`}
                className="surface-elevated p-4 flex items-center justify-between gap-3 hover:border-white/20 transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-mono-num text-[10px] text-[#98A2B3] uppercase">
                    {getStatusLabel(pact.status)} · {formatShortDate(pact.startDate, locale)}
                  </div>
                  <div className="font-display text-sm font-bold text-[#F4F6F8] truncate">
                    {pact.title}
                  </div>
                </div>
                <span className="font-mono-num text-sm font-bold text-[#98A2B3] shrink-0">
                  {formatMoney(pact.potCents, pact.currency, locale)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
