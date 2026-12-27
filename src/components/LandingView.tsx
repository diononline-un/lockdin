"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  Dumbbell,
  Info,
  Lock,
  Scale,
  Shield,
  ShieldCheck,
  Target,
  Zap,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney } from "@/lib/format";
import { PACT_PRESETS, WORKOUT_CATEGORIES } from "@/lib/presets";

type DemoWeekState = "hit" | "partial" | "miss" | "pause";

interface DemoAthlete {
  id: string;
  name: string;
  initials: string;
  target: number;
  weeks: DemoWeekState[];
}

// Deterministic illustrative sample matrix (explicitly labeled as demo data [M-05 UWG]).
const DEMO_ATHLETES: DemoAthlete[] = [
  {
    id: "demo-1",
    name: "Alex (Demo)",
    initials: "AX",
    target: 3,
    weeks: Array.from({ length: 52 }, (_, i) => {
      if (i === 11 || i === 29) return "pause";
      if (i === 19 || i === 44) return "partial";
      if (i === 37) return "miss";
      return "hit";
    }),
  },
  {
    id: "demo-2",
    name: "Maya (Demo)",
    initials: "MY",
    target: 4,
    weeks: Array.from({ length: 52 }, (_, i) => {
      if (i === 6 || i === 22 || i === 33) return "pause";
      if (i === 14 || i === 26 || i === 48) return "miss";
      if (i === 3 || i === 41) return "partial";
      return "hit";
    }),
  },
  {
    id: "demo-3",
    name: "Jonas (Demo)",
    initials: "JN",
    target: 3,
    weeks: Array.from({ length: 52 }, (_, i) => {
      if (i === 17) return "pause";
      if (i === 8 || i === 24 || i === 35 || i === 46) return "miss";
      if (i === 12 || i === 31) return "partial";
      return "hit";
    }),
  },
];

export function LandingView({
  isAuthenticated,
  limP2pEnabled,
  commitmentCashbackEnabled = false,
  commitmentPassServiceFeeCents = 1900,
  soloPriceCents = 1900,
  groupPriceCents = 3900,
}: {
  isAuthenticated: boolean;
  limP2pEnabled: boolean;
  commitmentCashbackEnabled?: boolean;
  commitmentPassServiceFeeCents?: number;
  soloPriceCents?: number;
  groupPriceCents?: number;
}) {
  const { locale, t } = useI18n();
  const [range, setRange] = useState<"all" | "q1" | "q4">("all");
  const [selectedCell, setSelectedCell] = useState<{
    athlete: DemoAthlete;
    weekIndex: number;
    state: DemoWeekState;
  }>({
    athlete: DEMO_ATHLETES[0],
    weekIndex: 11,
    state: "pause",
  });

  const visibleIndices = useMemo(() => {
    if (range === "q1") return Array.from({ length: 13 }, (_, i) => i);
    if (range === "q4") return Array.from({ length: 13 }, (_, i) => 39 + i);
    return Array.from({ length: 52 }, (_, i) => i);
  }, [range]);

  const demoPotCents = useMemo(() => {
    const misses = DEMO_ATHLETES.reduce(
      (sum, a) => sum + a.weeks.filter((w) => w === "miss").length,
      0
    );
    return misses * 2000;
  }, []);

  const selfHostedItems = t.ui.landing.selfHostedPoints.split("|");
  const hostedItems = t.ui.landing.hostedPoints.split("|");
  const commitmentItems = t.ui.landing.commitmentPoints.split("|");

  const getStateLabel = (state: DemoWeekState) => {
    if (state === "hit") return t.warRoom.legendHit;
    if (state === "partial") return t.warRoom.legendPartial;
    if (state === "miss") return t.warRoom.legendMiss;
    return t.warRoom.neutralPauseLabel;
  };

  return (
    <div className="flex flex-col gap-12 sm:gap-16 pb-6">
      {/* Hero */}
      <section className="pt-4 sm:pt-10 flex flex-col gap-6">
        <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-[#111317] border border-white/10 font-mono-num text-[11px] font-semibold tracking-wider text-[#C8FF00]">
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>{t.landing.heroBadge}</span>
        </div>

        <div className="flex flex-col gap-4 max-w-3xl">
          <h1 className="font-display text-4xl sm:text-6xl font-bold tracking-tight text-[#F4F6F8] leading-[1.04]">
            {t.landing.heroTitle}
          </h1>
          <p className="text-base sm:text-lg text-[#98A2B3] leading-relaxed max-w-2xl">
            {t.landing.heroSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={isAuthenticated ? "/pacts/new" : "/register"}
            className="btn-volt text-sm sm:text-base py-3 px-6"
          >
            <span>{t.landing.heroPrimaryCta}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </Link>
          <Link href="/pacts/new" className="btn-ghost text-sm sm:text-base py-3 px-5">
            <span>{t.ui.landing.createPactCta}</span>
          </Link>
          <Link
            href="/leaderboard"
            className="text-xs sm:text-sm font-medium text-[#98A2B3] hover:text-[#F4F6F8] px-3 py-2 underline-offset-4 hover:underline"
          >
            {t.landing.heroSecondaryCta}
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 max-w-3xl">
          {[
            { label: t.landing.statsWeeks, value: "52W" },
            { label: t.landing.statsPresets, value: "05" },
            { label: t.landing.statsSports, value: "10" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="surface-panel px-4 py-3.5 flex items-center justify-between gap-3"
            >
              <span className="text-xs text-[#98A2B3] font-medium">{stat.label}</span>
              <span className="font-mono-num text-xl font-bold text-[#C8FF00]">{stat.value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Demo 52-Week Stacked-Plate Preview Matrix */}
      <section className="surface-panel p-5 sm:p-7 flex flex-col gap-5 border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="flex flex-col gap-2">
            <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded bg-[#FF5A1F]/12 border border-[#FF5A1F]/40 font-mono-num text-[10px] font-bold tracking-wider text-[#FF5A1F]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{t.common.demoDataBadge}</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F4F6F8]">
              {t.ui.landing.demoMatrixTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[#98A2B3]">
              {t.landing.demoNotice} {t.ui.landing.demoMatrixSub}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="surface-elevated px-3 py-1.5 flex items-center gap-2">
              <span className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
                Demo Pot
              </span>
              <span className="font-mono-num text-sm font-bold text-[#FF5A1F]">
                {formatMoney(demoPotCents, "EUR", locale)}
              </span>
            </div>
            <div className="inline-flex rounded-[10px] bg-[#090A0C] border border-white/10 p-0.5">
              {(
                [
                  { id: "all", label: t.ui.landing.demoFilterAll },
                  { id: "q1", label: t.ui.landing.demoFilterQ1 },
                  { id: "q4", label: t.ui.landing.demoFilterQ4 },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRange(tab.id)}
                  className={cn(
                    "px-2.5 py-1 rounded-[8px] font-mono-num text-[11px] font-semibold transition-colors cursor-pointer",
                    range === tab.id
                      ? "bg-[#181B21] text-[#C8FF00]"
                      : "text-[#98A2B3] hover:text-[#F4F6F8]"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="matrix-scroll overflow-x-auto pb-2">
          <div className="min-w-[680px] flex flex-col gap-3">
            {/* Week axis */}
            <div className="flex items-center gap-2 pl-[156px]">
              {visibleIndices.map((wIdx) => (
                <div
                  key={wIdx}
                  className="flex-1 min-w-[11px] text-center font-mono-num text-[9px] text-[#667085]"
                >
                  {visibleIndices.length <= 13 || wIdx === 0 || (wIdx + 1) % 4 === 0
                    ? `${t.ui.landing.weekPrefix}${String(wIdx + 1).padStart(2, "0")}`
                    : ""}
                </div>
              ))}
            </div>

            {DEMO_ATHLETES.map((athlete) => (
              <div key={athlete.id} className="flex items-center gap-2">
                <div className="w-[148px] shrink-0 flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-lg bg-[#181B21] border border-white/10 font-mono-num text-[11px] font-bold text-[#F4F6F8] flex items-center justify-center shrink-0">
                    {athlete.initials}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F4F6F8] truncate">
                      {athlete.name}
                    </div>
                    <div className="font-mono-num text-[10px] text-[#98A2B3]">
                      {athlete.target}x / {t.common.week}
                    </div>
                  </div>
                </div>

                <div className="flex-1 flex items-center gap-[3px]">
                  {visibleIndices.map((wIdx) => {
                    const state = athlete.weeks[wIdx];
                    const isSelected =
                      selectedCell.athlete.id === athlete.id && selectedCell.weekIndex === wIdx;
                    return (
                      <button
                        key={wIdx}
                        type="button"
                        onClick={() => setSelectedCell({ athlete, weekIndex: wIdx, state })}
                        onMouseEnter={() => setSelectedCell({ athlete, weekIndex: wIdx, state })}
                        aria-label={`${athlete.name} ${t.ui.landing.weekPrefix}${wIdx + 1}: ${getStateLabel(state)}`}
                        className={cn(
                          "flex-1 min-w-[11px] flex flex-col gap-[2px] p-[2px] rounded-[4px] border transition-colors cursor-pointer",
                          isSelected
                            ? "border-[#F4F6F8] bg-[#181B21]"
                            : "border-transparent hover:border-white/25"
                        )}
                      >
                        {[0, 1, 2].map((plate) => {
                          let bg = "bg-white/[0.08]";
                          if (state === "hit") bg = "bg-[#C8FF00]";
                          else if (state === "partial")
                            bg = plate === 0 ? "bg-white/[0.08]" : "bg-[#C8FF00]";
                          else if (state === "miss")
                            bg = plate === 2 ? "bg-[#FF5A1F]" : "bg-[#FF5A1F]/35";
                          else if (state === "pause") bg = "bg-[#475569]";
                          return <span key={plate} className={cn("h-2 w-full rounded-[2px]", bg)} />;
                        })}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Tooltip & Legend */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-3 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[#98A2B3]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#C8FF00]" />
              {t.warRoom.legendHit}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#C8FF00]/75 border border-white/20" />
              {t.warRoom.legendPartial}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#FF5A1F]" />
              {t.warRoom.legendMiss}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#475569]" />
              {t.warRoom.neutralPauseLabel}
            </span>
          </div>

          <div className="surface-elevated px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-semibold text-[#F4F6F8]">{selectedCell.athlete.name}</span>
            <span className="font-mono-num text-[#98A2B3]">
              {t.ui.landing.weekPrefix}
              {String(selectedCell.weekIndex + 1).padStart(2, "0")}
            </span>
            <span
              className={cn(
                "font-mono-num font-bold",
                selectedCell.state === "hit" && "text-[#C8FF00]",
                selectedCell.state === "partial" && "text-[#C8FF00]",
                selectedCell.state === "miss" && "text-[#FF5A1F]",
                selectedCell.state === "pause" && "text-[#98A2B3]"
              )}
            >
              {getStateLabel(selectedCell.state)}
            </span>
            <span className="font-mono-num text-[#98A2B3]">
              {selectedCell.state === "miss"
                ? `+${formatMoney(2000, "EUR", locale)}`
                : formatMoney(0, "EUR", locale)}
            </span>
          </div>
        </div>
      </section>

      {/* How it works + Platform Highlights */}
      <section className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {t.landing.howItWorksTitle}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { icon: Lock, title: t.landing.step1Title, desc: t.landing.step1Desc },
            { icon: Camera, title: t.landing.step2Title, desc: t.landing.step2Desc },
            { icon: Target, title: t.landing.step3Title, desc: t.landing.step3Desc },
          ].map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.title} className="surface-panel p-5 flex flex-col gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#181B21] border border-white/10 flex items-center justify-center">
                  <Icon className="w-4 h-4 text-[#C8FF00]" />
                </div>
                <h3 className="font-display text-base font-bold text-[#F4F6F8]">{step.title}</h3>
                <p className="text-xs sm:text-sm text-[#98A2B3] leading-relaxed">{step.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="pt-4 flex flex-col gap-4">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F4F6F8]">
            {t.ui.landing.highlightsTitle}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                icon: Dumbbell,
                title: t.ui.landing.highlightProofTitle,
                desc: t.ui.landing.highlightProofDesc,
              },
              {
                icon: Shield,
                title: t.ui.landing.highlightPrivacyTitle,
                desc: t.ui.landing.highlightPrivacyDesc,
              },
              {
                icon: Scale,
                title: t.ui.landing.highlightLegalTitle,
                desc: t.ui.landing.highlightLegalDesc,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="surface-elevated p-5 flex flex-col gap-2.5 border border-white/[0.08]"
                >
                  <div className="flex items-center gap-2 text-[#C8FF00]">
                    <Icon className="w-4 h-4 shrink-0" />
                    <h3 className="font-display text-sm font-bold text-[#F4F6F8]">{item.title}</h3>
                  </div>
                  <p className="text-xs text-[#98A2B3] leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5 Presets Showcase */}
      <section className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {t.ui.landing.presetsTitle}
          </h2>
          <p className="text-sm text-[#98A2B3] max-w-2xl">{t.ui.landing.presetsSubtitle}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {PACT_PRESETS.map((preset) => (
            <Link
              key={preset.id}
              href={`/pacts/new?preset=${preset.id}`}
              className="surface-panel p-5 flex flex-col gap-3 hover:border-[#C8FF00]/45 transition-colors group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded bg-[#181B21] border border-white/10 text-[#C8FF00]">
                  {preset.code}
                </span>
                <div className="flex items-center gap-1" aria-label={t.ui.landing.intensityLabel}>
                  {[1, 2, 3, 4].map((lvl) => (
                    <span
                      key={lvl}
                      className={cn(
                        "w-2.5 h-2 rounded-[2px]",
                        lvl <= preset.intensity ? "bg-[#C8FF00]" : "bg-white/10"
                      )}
                    />
                  ))}
                </div>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#F4F6F8] group-hover:text-[#C8FF00] transition-colors">
                  {preset.label[locale]}
                </h3>
                <p className="text-xs font-medium text-[#F4F6F8]/80 mt-0.5">
                  {preset.tagline[locale]}
                </p>
              </div>
              <p className="text-xs text-[#98A2B3] leading-relaxed flex-1">
                {preset.description[locale]}
              </p>
              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between font-mono-num text-[11px] text-[#98A2B3]">
                <span>
                  {preset.defaults.durationWeeks}W · {preset.defaults.workoutsPerWeek}x/W
                </span>
                <span className="text-[#FF5A1F] font-semibold">
                  {formatMoney(preset.defaults.penaltyCents, "EUR", locale)}/miss
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* 10 Sport Categories Showcase */}
      <section className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {t.ui.landing.sportsTitle}
          </h2>
          <p className="text-sm text-[#98A2B3] max-w-2xl">{t.ui.landing.sportsSubtitle}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {WORKOUT_CATEGORIES.map((cat, idx) => (
            <div key={cat.id} className="surface-panel p-4 flex flex-col gap-1.5">
              <span className="font-mono-num text-[10px] font-bold text-[#667085]">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <h3 className="text-sm font-bold text-[#F4F6F8] leading-snug">
                {cat.label[locale]}
              </h3>
              <p className="font-mono-num text-[11px] text-[#C8FF00]">{cat.ruleHint[locale]}</p>
              {cat.proofHint && (
                <p className="text-[10px] text-[#98A2B3] leading-relaxed mt-0.5 flex items-start gap-1">
                  <Info className="w-3 h-3 shrink-0 mt-0.5 text-[#98A2B3]" />
                  <span>{cat.proofHint[locale]}</span>
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Self-Hosted MIT vs Hosted Season Pass */}
      <section className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F6F8]">
            {t.ui.landing.compareTitle}
          </h2>
          <p className="text-sm text-[#98A2B3] max-w-2xl">{t.ui.landing.compareSubtitle}</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="surface-panel p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded bg-[#181B21] border border-white/10 text-[#98A2B3]">
                {t.ui.landing.selfHostedBadge}
              </span>
              <span className="font-mono-num text-xs text-[#98A2B3]">{t.brand.mitBadge}</span>
            </div>
            <div>
              <h3 className="font-display text-2xl font-bold text-[#F4F6F8]">
                {t.ui.landing.selfHostedTitle}
              </h3>
              <div className="font-mono-num text-3xl font-bold text-[#F4F6F8] mt-1">
                {t.ui.landing.selfHostedPrice}
              </div>
            </div>
            <ul className="flex flex-col gap-2.5 text-sm text-[#98A2B3] flex-1">
              {selfHostedItems.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C8FF00] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <Link href="/register" className="btn-ghost text-sm w-full">
              {t.landing.ezModeTitle}
            </Link>
          </div>

          <div className="surface-panel p-6 flex flex-col gap-5 border-[#C8FF00]/35">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded bg-[#C8FF00]/12 border border-[#C8FF00]/35 text-[#C8FF00]">
                {t.ui.landing.hostedBadge}
              </span>
              <span className="font-mono-num text-xs text-[#98A2B3]">{t.common.inclVat}</span>
            </div>
            <div>
              <h3 className="font-display text-2xl font-bold text-[#F4F6F8]">
                {t.ui.landing.hostedTitle}
              </h3>
              <div className="font-mono-num text-3xl font-bold text-[#C8FF00] mt-1">
                {formatMoney(soloPriceCents, "EUR", locale)} /{" "}
                {formatMoney(groupPriceCents, "EUR", locale)}{" "}
                <span className="text-sm font-normal text-[#98A2B3]">
                  /{t.common.year} · {t.common.inclVat}
                </span>
              </div>
            </div>
            <ul className="flex flex-col gap-2.5 text-sm text-[#F4F6F8]/90 flex-1">
              {hostedItems.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#C8FF00] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <Link
              href={isAuthenticated ? "/settings#season-pass" : "/register"}
              className="btn-volt text-sm w-full"
            >
              {t.landing.heroPrimaryCta}
              <ArrowRight className="w-4 h-4 shrink-0" />
            </Link>
          </div>

          <div className="surface-panel p-6 flex flex-col gap-5 border-white/15">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded bg-[#181B21] border border-white/15 text-[#F4F6F8]">
                {t.ui.landing.commitmentBadge}
              </span>
              <span
                className={cn(
                  "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                  commitmentCashbackEnabled
                    ? "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]"
                    : "bg-[#FF5A1F]/12 border-[#FF5A1F]/40 text-[#FF5A1F]"
                )}
              >
                {commitmentCashbackEnabled
                  ? t.ui.landing.commitmentStatusActive
                  : t.ui.landing.commitmentStatusGated}
              </span>
            </div>
            <div>
              <h3 className="font-display text-2xl font-bold text-[#F4F6F8]">
                {t.ui.landing.commitmentTitle}
              </h3>
              <div className="font-mono-num text-sm font-bold text-[#C8FF00] mt-1.5">
                IRON {formatMoney(10000, "EUR", locale)} · TITANIUM{" "}
                {formatMoney(20000, "EUR", locale)} · OBSIDIAN{" "}
                {formatMoney(30000, "EUR", locale)}
              </div>
              <p className="font-mono-num text-xs text-[#98A2B3] mt-1">
                {t.common.inclVat} · {t.ui.settings.commitmentServiceFeeLabel}:{" "}
                <strong className="text-[#F4F6F8]">
                  {formatMoney(commitmentPassServiceFeeCents, "EUR", locale)}
                </strong>
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono-num text-[11px]">
              {[
                { label: "IRON", gross: 10000 },
                { label: "TITANIUM", gross: 20000 },
                { label: "OBSIDIAN", gross: 30000 },
              ].map((tier) => (
                <div
                  key={tier.label}
                  className="rounded-lg bg-[#0d0f13] border border-white/[0.08] p-2.5 flex flex-col gap-0.5"
                >
                  <span className="text-[10px] font-bold text-[#98A2B3]">{tier.label}</span>
                  <span className="font-bold text-[#F4F6F8]">
                    {formatMoney(tier.gross, "EUR", locale)}
                  </span>
                  <span className="text-[10px] text-[#C8FF00]">
                    max. {formatMoney(tier.gross - commitmentPassServiceFeeCents, "EUR", locale)}
                  </span>
                </div>
              ))}
            </div>
            <ul className="flex flex-col gap-2 text-xs text-[#98A2B3] flex-1">
              {commitmentItems.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#C8FF00] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            {!commitmentCashbackEnabled && (
              <p className="font-mono-num text-[10px] text-[#FF5A1F]">
                [{t.ui.landing.commitmentGatedNote}]
              </p>
            )}
            <Link
              href={isAuthenticated ? "/settings#commitment-pass" : "/register"}
              className="btn-ghost text-sm w-full"
            >
              {t.ui.landing.commitmentCta}
              <ArrowRight className="w-4 h-4 shrink-0" />
            </Link>
          </div>
        </div>

        <div className="surface-elevated p-4 flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-[#98A2B3]">
          <ShieldCheck className="w-5 h-5 text-[#FF5A1F] shrink-0" />
          <p className="leading-relaxed">
            <strong className="text-[#F4F6F8]">{t.landing.limModeTitle}:</strong>{" "}
            {t.landing.limModeDesc}{" "}
            <span className="font-mono-num text-[#FF5A1F]">
              [{limP2pEnabled ? "ENABLE_LIM_P2P_POTS=true" : "ENABLE_LIM_P2P_POTS=false"}]
            </span>
          </p>
        </div>
      </section>
    </div>
  );
}
