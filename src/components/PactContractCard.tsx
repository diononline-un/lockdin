"use client";

import React, { useState } from "react";
import { Check, Copy, Lock, ShieldCheck } from "lucide-react";
import type { PactRules, PayoutRule, StakeMode } from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import { WORKOUT_CATEGORIES } from "@/lib/presets";
import { SportIcon } from "./SportIcon";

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

  const shortHash = rulesHash
    ? `${rulesHash.slice(0, 8)}…${rulesHash.slice(-6)}`
    : null;

  return (
    <div
      className={cn(
        "surface-panel p-5 sm:p-6 flex flex-col gap-4",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0" />
          <span className="font-mono-num text-[11px] font-bold uppercase tracking-wider text-[var(--accent-volt-text)]">
            {mode === "locked" ? t.ui.pact.lockedBadge : t.ui.pact.previewBadge}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono-num text-[10px] font-semibold text-[var(--text-primary)]">
          <ShieldCheck className="w-3 h-3 text-[var(--accent-volt-text)]" />
          {t.ui.pact.dropOffBadge}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="font-display text-xl font-bold text-[var(--text-primary)] break-words">
          {title.trim() || t.newPact.pactTitlePlaceholder}
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
          <span
            className={cn(
              "font-mono-num font-semibold px-2 py-0.5 rounded border",
              stakeMode === "locked_in_mode"
                ? "bg-[var(--accent-orange-soft)] text-[var(--accent-orange)] border-[var(--accent-orange-border)]"
                : "bg-[var(--accent-volt-soft)] text-[var(--accent-volt-text)] border-[var(--accent-volt-border)]"
            )}
          >
            {stakeMode === "locked_in_mode" ? t.ui.pact.limBadge : t.ui.dashboard.ezBadge}
          </span>
          <span className="font-mono-num">{formatShortDate(startDate, locale)}</span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="font-mono-num">
            {durationWeeks} {t.common.weeks}
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.penaltyLabel}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[var(--accent-orange)] mt-0.5">
            {formatMoney(penaltyCents, currency, locale)}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.minMaxLabel}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[var(--text-primary)] mt-0.5">
            {rulesJson.allowIndividualTargets
              ? `${rulesJson.minWorkoutsPerWeek}–${rulesJson.maxWorkoutsPerWeek}x / ${t.common.week}`
              : `${workoutsPerWeek}x / ${t.common.week}`}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.monthlyCapShort}
          </dt>
          <dd className="font-mono-num text-sm font-bold text-[var(--text-primary)] mt-0.5">
            {formatMoney(rulesJson.maxMonthlyPenaltyCents, currency, locale)}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.graceDaysLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[var(--text-primary)] mt-0.5">
            {Math.round(rulesJson.gracePeriodHours / 24)} {t.common.days}
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.makeUpLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[var(--text-primary)] mt-0.5">
            +{rulesJson.makeUpWindowWeeks}W
          </dd>
        </div>

        <div className="surface-elevated p-3">
          <dt className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
            {t.ui.pact.sickLabel}
          </dt>
          <dd className="font-mono-num text-sm font-semibold text-[var(--text-primary)] mt-0.5">
            {rulesJson.sickDaysPerYear}{t.common.daysShort} / {t.common.year}
          </dd>
        </div>
      </dl>

      <div className="flex flex-col gap-2 text-xs text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-3">
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.newPact.payoutRuleLabel}</span>
          <span className="text-[var(--text-primary)] font-medium text-right">{payoutLabel}</span>
        </div>
        {payoutRule === "charity" && rulesJson.charityName && (
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.newPact.charityNameLabel}</span>
            <span className="text-[var(--text-primary)] font-medium">{rulesJson.charityName}</span>
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.flexLabel}</span>
          <span className="font-mono-num text-[var(--text-primary)]">
            {rulesJson.allowCycleRecoveryFlex ? `${rulesJson.monthlyFlexCredits}${t.common.perMonth}` : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.halfCreditLabel}</span>
          <span className="font-mono-num text-[var(--text-primary)]">
            {rulesJson.allowHalfCreditWorkouts ? t.ui.pact.yes : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.apiPhotoLabel}</span>
          <span className="font-mono-num text-[var(--text-primary)]">
            {rulesJson.requirePhotoWithApiSync ? t.ui.pact.yes : t.ui.pact.no}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{t.ui.pact.mirrorLabel}</span>
          <span className="font-mono-num text-[var(--text-primary)]">
            {rulesJson.requireDay1MirrorPhoto
              ? `${t.warRoom.capsuleTitle} (${t.ui.warRoom.checkpointDay1})`
              : rulesJson.enableMonthlyMirrorCheckpoints
                ? t.common.optional
                : t.ui.pact.no}
          </span>
        </div>
        {stakeMode === "locked_in_mode" && (
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.newPact.orderFeeLabel}</span>
            <span className="font-mono-num text-[var(--accent-orange)] font-semibold">
              +{rulesJson.platformFeePct}%
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-3">
        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
          {t.ui.pact.categoriesHeading} ({categories.length})
        </span>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <span
              key={cat}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)]"
            >
              <SportIcon
                category={cat}
                size={13}
                className="text-[var(--accent-volt-text)] shrink-0"
              />
              <span>{t.newPact.sports[cat] ?? cat}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-3">
        <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)]">
          {t.ui.pact.sourcesHeading} ({rulesJson.allowedSources.length})
        </span>
        <div className="flex flex-wrap gap-1.5">
          {rulesJson.allowedSources.map((src) => (
            <span
              key={src}
              className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono-num text-[10px] text-[var(--text-secondary)]"
            >
              {t.newPact.sources[src] ?? src}
            </span>
          ))}
        </div>
      </div>

      <div className="rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--text-secondary)] shrink-0">
            {t.ui.pact.rulesHashShort}
          </span>
          <code
            title={rulesHash ?? undefined}
            className="font-mono-num text-[11px] text-[var(--text-primary)] truncate"
          >
            {shortHash ?? t.ui.pact.hashComputing}
          </code>
        </div>
        {rulesHash && (
          <button
            type="button"
            onClick={handleCopyHash}
            className="inline-flex items-center gap-1 text-[10px] font-mono-num text-[var(--accent-volt-text)] hover:underline cursor-pointer shrink-0"
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? t.common.copied : t.common.copy}</span>
          </button>
        )}
      </div>
    </div>
  );
}
