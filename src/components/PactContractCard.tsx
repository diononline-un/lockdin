"use client";

import React, { useState } from "react";
import { Check, Copy, Lock, ShieldCheck } from "lucide-react";
import type { PactRules, PayoutRule, StakeMode } from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import { WORKOUT_CATEGORIES } from "@/lib/presets";

export interface PactContractCardProps {
  title: string;
  stakeMode: StakeMode;
  payoutRule: PayoutRule;
  durationWeeks: number;
  workoutsPerWeek: number;
  penaltyCents: number;
  currency: string;
  startDate: string;
  rulesJson: PactRules;
  rulesHash: string | null;
  mode?: "preview" | "locked";
  className?: string;
}

export function PactContractCard({
  title,
  stakeMode,
  payoutRule,
  durationWeeks,
  workoutsPerWeek,
  penaltyCents,
  currency,
  startDate,
  rulesJson,
  rulesHash,
  mode = "preview",
  className,
}: PactContractCardProps) {
  const { locale, t } = useI18n();
  const [copied, setCopied] = useState(false);

  const payoutLabel = t.newPact.payoutRules[payoutRule] ?? payoutRule;
  const categories =
    rulesJson.allowedCategories && rulesJson.allowedCategories.length > 0
      ? rulesJson.allowedCategories
      : WORKOUT_CATEGORIES.map((c) => c.id);

  const handleCopyHash = async () => {
    if (!rulesHash) return;
    try {
      await navigator.clipboard.writeText(rulesHash);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in non-HTTPS contexts
    }
  };

  return (
    <div
      className={cn(
        "surface-panel p-5 sm:p-6 flex flex-col gap-4 border-white/10",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#C8FF00] shrink-0" />
          <span className="font-mono-num text-[11px] font-bold uppercase tracking-wider text-[#C8FF00]">
            {mode === "locked" ? t.ui.pact.lockedBadge : t.ui.pact.previewBadge}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#181B21] border border-white/10 font-mono-num text-[10px] font-semibold text-[#F4F6F8]">
          <ShieldCheck className="w-3 h-3 text-[#C8FF00]" />
          {t.ui.pact.dropOffBadge}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="font-display text-xl font-bold text-[#F4F6F8] break-words">
          {title.trim() || t.newPact.pactTitlePlaceholder}
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#98A2B3]">
          <span
            className={cn(
              "font-mono-num font-semibold px-2 py-0.5 rounded border",
              stakeMode === "locked_in_mode"
                ? "bg-[#FF5A1F]/12 text-[#FF5A1F] border-[#FF5A1F]/40"
                : "bg-[#C8FF00]/10 text-[#C8FF00] border-[#C8FF00]/30"
            )}
          >
            {stakeMode === "locked_in_mode" ? "LOCKED-IN-MODE" : "EZ-MODE · FREE"}
          </span>
          <span className="font-mono-num">{formatShortDate(startDate, locale)}</span>
          <span className="text-[#667085]">·</span>
          <span className="font-mono-num">
            {durationWeeks} {t.common.weeks}
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.newPact.penaltyPerMissLabel.replace(" (€)", "")}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[#FF5A1F] mt-0.5">
            {formatMoney(penaltyCents, currency, locale)}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.ui.pact.minMaxLabel}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[#F4F6F8] mt-0.5">
            {rulesJson.allowIndividualTargets
              ? `${rulesJson.minWorkoutsPerWeek}–${rulesJson.maxWorkoutsPerWeek}x / ${t.common.week}`
              : `${workoutsPerWeek}x / ${t.common.week}`}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.newPact.monthlyCapLabel.replace(" (€)", "")}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[#F4F6F8] mt-0.5">
            {formatMoney(rulesJson.maxMonthlyPenaltyCents, currency, locale)}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.ui.pact.graceDaysLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[#F4F6F8] mt-0.5">
            {Math.round(rulesJson.gracePeriodHours / 24)} {t.common.days}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.ui.pact.makeUpLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[#F4F6F8] mt-0.5">
            +{rulesJson.makeUpWindowWeeks}W
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
            {t.ui.pact.sickLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[#F4F6F8] mt-0.5">
            {rulesJson.sickDaysPerYear}d / {t.common.year}
          </dd>
        </div>
      </dl>

      <div className="flex flex-col gap-2 text-xs text-[#98A2B3] border-t border-white/[0.06] pt-3">
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.newPact.payoutRuleLabel}</span>
          <span className="text-[#F4F6F8] font-medium text-right">{payoutLabel}</span>
        </div>
        {payoutRule === "charity" && rulesJson.charityName && (
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.newPact.charityNameLabel}</span>
            <span className="text-[#F4F6F8] font-medium">{rulesJson.charityName}</span>
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.flexLabel}</span>
          <span className="font-mono-num text-[#F4F6F8]">
            {rulesJson.allowCycleRecoveryFlex ? `${rulesJson.monthlyFlexCredits}/mo` : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.halfCreditLabel}</span>
          <span className="font-mono-num text-[#F4F6F8]">
            {rulesJson.allowHalfCreditWorkouts ? t.ui.pact.yes : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.apiPhotoLabel}</span>
          <span className="font-mono-num text-[#F4F6F8]">
            {rulesJson.requirePhotoWithApiSync ? t.ui.pact.yes : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.mirrorLabel}</span>
          <span className="font-mono-num text-[#F4F6F8]">
            {rulesJson.requireDay1MirrorPhoto
              ? `${t.warRoom.capsuleTitle} (Day 1)`
              : rulesJson.enableMonthlyMirrorCheckpoints
                ? t.common.optional
                : t.ui.pact.no}
          </span>
        </div>
        {stakeMode === "locked_in_mode" && (
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.newPact.orderFeeLabel}</span>
            <span className="font-mono-num text-[#FF5A1F] font-semibold">
              +{rulesJson.platformFeePct}%
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-white/[0.06] pt-3">
        <span className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
          {t.ui.pact.categoriesHeading} ({categories.length})
        </span>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <span
              key={cat}
              className="px-2 py-0.5 rounded bg-[#181B21] border border-white/[0.08] text-[10px] font-medium text-[#F4F6F8]"
            >
              {t.newPact.sports[cat] ?? cat}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-white/[0.06] pt-3">
        <span className="text-[10px] font-mono-num uppercase text-[#98A2B3]">
          {t.ui.pact.sourcesHeading} ({rulesJson.allowedSources.length})
        </span>
        <div className="flex flex-wrap gap-1.5">
          {rulesJson.allowedSources.map((src) => (
            <span
              key={src}
              className="px-2 py-0.5 rounded bg-[#181B21] border border-white/[0.08] font-mono-num text-[10px] text-[#98A2B3]"
            >
              {t.newPact.sources[src] ?? src}
            </span>
          ))}
        </div>
      </div>

      <div className="rounded-[10px] bg-[#090A0C] border border-white/10 p-3 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono-num text-[10px] uppercase tracking-wider text-[#98A2B3]">
            {t.ui.pact.hashTitle}
          </span>
          {rulesHash && (
            <button
              type="button"
              onClick={handleCopyHash}
              className="inline-flex items-center gap-1 text-[10px] font-mono-num text-[#C8FF00] hover:underline cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? t.common.copied : t.common.copy}</span>
            </button>
          )}
        </div>
        <code className="font-mono-num text-[11px] text-[#F4F6F8] break-all leading-relaxed">
          {rulesHash ?? t.ui.pact.hashComputing}
        </code>
      </div>
    </div>
  );
}
