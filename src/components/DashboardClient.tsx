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
  Zap,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import { getPresetById, normalizeInviteCode } from "@/lib/presets";
import type { PactStatus, PresetId, SeasonPassTier, StakeMode } from "@/db/schema";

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

const QUICK_START_PRESET_IDS: PresetId[] = ["sprint_90", "crew_pot", "standard_pact"];

function formatCreditCount(value: number): string {
  return Number(value.toFixed(1)).toString();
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
    const cleaned = normalizeInviteCode(inviteCode);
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
          <span className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-volt-text)]">
            {displayName}
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[var(--text-primary)]">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{t.dashboard.subtitle}</p>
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
          className="surface-panel p-4 border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[var(--accent-orange)] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[var(--accent-orange)]">
                {t.dashboard.graceAlertTitle}
              </h2>
              <p className="text-xs text-[var(--text-primary)] mt-0.5">
                {t.dashboard.graceAlertBody}
              </p>
            </div>
          </div>
          <Link href="/settings#lim" className="btn-danger text-xs shrink-0">
            {t.dashboard.seasonPassManageBtn}
          </Link>
        </div>
      )}

      {/* Zero-State Quick Start Onboarding */}
      {pacts.length === 0 && (
        <section className="surface-panel p-5 sm:p-7 flex flex-col gap-5 border-[var(--accent-volt-border)]">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-0.5 rounded bg-[var(--accent-volt-soft)] border border-[var(--accent-volt-border)] font-mono-num text-[10px] font-bold text-[var(--accent-volt-text)]">
                <Zap className="w-3 h-3" />
                <span>{t.dashboard.emptyTitle}</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                {t.dashboard.quickStartTitle}
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">{t.dashboard.quickStartSub}</p>
            </div>

            <form
              onSubmit={handleJoinCode}
              className="surface-elevated p-3.5 flex flex-col gap-2 lg:min-w-[300px]"
            >
              <label
                htmlFor="quick-start-join-code"
                className="text-xs font-semibold text-[var(--text-primary)]"
              >
                {t.dashboard.joinWithCodeLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id="quick-start-join-code"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => {
                    setInviteCode(e.target.value.toUpperCase());
                    if (joinError) setJoinError(null);
                  }}
                  placeholder={t.dashboard.joinWithCodePlaceholder}
                  className="input-dark font-mono-num uppercase text-xs py-2"
                />
                <button type="submit" className="btn-volt text-xs px-3.5 py-2 shrink-0">
                  {t.dashboard.joinBtn}
                </button>
              </div>
              {joinError && (
                <span className="text-[11px] text-[var(--accent-orange)]">{joinError}</span>
              )}
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {QUICK_START_PRESET_IDS.map((presetId) => {
              const preset = getPresetById(presetId);
              return (
                <Link
                  key={preset.id}
                  href={`/pacts/new?preset=${preset.id}`}
                  className="surface-elevated p-4 flex flex-col gap-2.5 border border-[var(--border-subtle)] hover:border-[var(--accent-volt-border)] transition-colors group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[var(--accent-volt-text)]">
                      {preset.code}
                    </span>
                    <div className="flex items-center gap-1" aria-hidden="true">
                      {[1, 2, 3, 4].map((lvl) => (
                        <span
                          key={lvl}
                          className={cn(
                            "w-2 h-1.5 rounded-[2px]",
                            lvl <= preset.intensity
                              ? "bg-[var(--accent-volt-text)]"
                              : "bg-[var(--plate-empty)]"
                          )}
                        />
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-volt-text)] transition-colors">
                      {preset.label[locale]}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {preset.tagline[locale]}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between font-mono-num text-[11px] text-[var(--text-secondary)]">
                    <span>
                      {preset.defaults.durationWeeks}W · {preset.defaults.workoutsPerWeek}x/W
                    </span>
                    <span className="text-[var(--accent-orange)] font-semibold flex items-center gap-1">
                      {formatMoney(preset.defaults.penaltyCents, "EUR", locale)}
                      {t.common.perMiss}
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--accent-volt-text)]" />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Telemetry Stats */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.dashboard.statsActivePacts}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            {activePacts.length}
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.dashboard.statsWeekProgress}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[var(--accent-volt-text)]">
            {formatCreditCount(thisWeekDone)}
            <span className="text-base text-[var(--text-secondary)]">/{thisWeekTarget}</span>
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)] flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 text-[var(--accent-volt-text)]" />
            {t.dashboard.statsCurrentStreak}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            {currentStreakWeeks}W
          </span>
        </div>

        <div className="surface-panel p-4 sm:p-5 flex flex-col gap-1">
          <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.dashboard.statsPotExposure}
          </span>
          <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[var(--accent-orange)]">
            {formatMoney(totalExposureCap, "EUR", locale)}
          </span>
        </div>
      </section>

      {/* Season Pass Banner + Quick Join Code */}
      <section className={cn("grid grid-cols-1 gap-4", pacts.length > 0 && "lg:grid-cols-3")}>
        <div
          className={cn(
            "surface-panel p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4",
            pacts.length > 0 && "lg:col-span-2"
          )}
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
              <ShieldCheck
                className={cn(
                  "w-4 h-4",
                  seasonPassTier !== "none"
                    ? "text-[var(--accent-volt-text)]"
                    : "text-[var(--text-secondary)]"
                )}
              />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  {t.dashboard.seasonPassBannerTitle}
                </h2>
                <span
                  className={cn(
                    "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                    seasonPassTier !== "none"
                      ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  )}
                >
                  {getPassLabel()}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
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

        {pacts.length > 0 && (
          <form onSubmit={handleJoinCode} className="surface-panel p-5 flex flex-col gap-2.5">
            <label
              htmlFor="join-code-input"
              className="text-xs font-semibold text-[var(--text-primary)]"
            >
              {t.dashboard.joinWithCodeLabel}
            </label>
            <div className="flex gap-2">
              <input
                id="join-code-input"
                type="text"
                value={inviteCode}
                onChange={(e) => {
                  setInviteCode(e.target.value.toUpperCase());
                  if (joinError) setJoinError(null);
                }}
                placeholder={t.dashboard.joinWithCodePlaceholder}
                className="input-dark font-mono-num uppercase text-xs py-2"
              />
              <button type="submit" className="btn-ghost text-xs px-3.5 shrink-0">
                {t.dashboard.joinBtn}
              </button>
            </div>
            {joinError && (
              <span className="text-[11px] text-[var(--accent-orange)]">{joinError}</span>
            )}
          </form>
        )}
      </section>

      {/* Active & Recruiting Pacts */}
      {pacts.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
            {t.dashboard.activeSection}
          </h2>

          {activePacts.length === 0 ? (
            <div className="surface-panel p-8 flex flex-col items-center text-center gap-3">
              <Calendar className="w-8 h-8 text-[var(--text-secondary)]" />
              <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                {t.dashboard.emptyTitle}
              </h3>
              <p className="text-sm text-[var(--text-secondary)] max-w-md">
                {t.ui.dashboard.archivedOnlyEmpty}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                <Link href="/pacts/new" className="btn-volt text-sm">
                  <Plus className="w-4 h-4" />
                  {t.dashboard.newPactBtn}
                </Link>
                <a href="#join-code-input" className="btn-ghost text-sm">
                  {t.dashboard.joinWithCodeLabel}
                </a>
              </div>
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
                      pact.hasGraceAlert
                        ? "border-[var(--accent-orange-border)]"
                        : "border-[var(--border-subtle)]"
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1.5">
                          <span
                            className={cn(
                              "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                              pact.status === "active"
                                ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                                : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]"
                            )}
                          >
                            {getStatusLabel(pact.status).toUpperCase()}
                          </span>
                          <span
                            className={cn(
                              "font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded border",
                              pact.stakeMode === "locked_in_mode"
                                ? "bg-[var(--accent-orange-soft)] border-[var(--accent-orange-border)] text-[var(--accent-orange)]"
                                : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                            )}
                          >
                            {pact.stakeMode === "locked_in_mode"
                              ? t.ui.dashboard.limBadge
                              : t.ui.dashboard.ezBadge}
                          </span>
                        </div>
                        <h3 className="font-display text-lg font-bold text-[var(--text-primary)] truncate">
                          {pact.title}
                        </h3>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                          {t.ui.dashboard.potLabel}
                        </span>
                        <span className="font-mono-num text-lg font-bold text-[var(--accent-orange)]">
                          {formatMoney(pact.potCents, pact.currency, locale)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="surface-elevated p-2.5">
                        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                          {t.ui.dashboard.weekLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--text-primary)]">
                          {Math.min(pact.durationWeeks, pact.currentWeekIndex + 1)}/
                          {pact.durationWeeks}
                        </span>
                      </div>
                      <div className="surface-elevated p-2.5">
                        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                          {t.ui.dashboard.targetLabel}
                        </span>
                        <span
                          className={cn(
                            "font-mono-num font-bold flex items-center gap-1",
                            hit ? "text-[var(--accent-volt-text)]" : "text-[var(--text-primary)]"
                          )}
                        >
                          {hit && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                          {formatCreditCount(pact.myCompletedThisWeek)}/{pact.myTargetPerWeek}
                        </span>
                      </div>
                      <div className="surface-elevated p-2.5">
                        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                          <Users className="w-3 h-3 inline mr-1" />
                          {t.ui.dashboard.membersCount}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--text-primary)]">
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
      )}

      {/* Completed & Archived */}
      {archivedPacts.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-bold text-[var(--text-secondary)]">
            {t.dashboard.completedSection}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {archivedPacts.map((pact) => (
              <Link
                key={pact.id}
                href={`/pacts/${pact.id}`}
                className="surface-elevated p-4 flex items-center justify-between gap-3 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-mono-num text-[10px] text-[var(--text-secondary)] uppercase">
                    {getStatusLabel(pact.status)} · {formatShortDate(pact.startDate, locale)}
                  </div>
                  <div className="font-display text-sm font-bold text-[var(--text-primary)] truncate">
                    {pact.title}
                  </div>
                </div>
                <span className="font-mono-num text-sm font-bold text-[var(--text-secondary)] shrink-0">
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
