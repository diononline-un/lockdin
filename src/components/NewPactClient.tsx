"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, AlertTriangle, Info, Lock, ShieldCheck } from "lucide-react";
import type {
  CheckInSource,
  PactRules,
  PayoutRule,
  PresetId,
  StakeMode,
  WorkoutCategory,
} from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney } from "@/lib/format";
import { EZ_CURRENCIES } from "@/lib/config";
import {
  ALL_SOURCES,
  ALL_WORKOUT_CATEGORIES,
  PACT_PRESETS,
  WORKOUT_CATEGORIES,
  getPresetById,
} from "@/lib/presets";
import { PactContractCard } from "./PactContractCard";
import { computeRulesHashClient } from "./contract-hash-client";

export interface NewPactClientProps {
  initialPresetId?: PresetId;
  todayIso: string;
  limP2pEnabled: boolean;
  platformLimFeePct: number;
  operatorName: string;
}

export function NewPactClient({
  initialPresetId = "standard_pact",
  todayIso,
  limP2pEnabled,
  platformLimFeePct,
  operatorName,
}: NewPactClientProps) {
  const router = useRouter();
  const { locale, t } = useI18n();

  const initialPreset = getPresetById(initialPresetId);

  const [presetId, setPresetId] = useState<PresetId>(initialPreset.id);
  const [title, setTitle] = useState("");
  const [stakeMode, setStakeMode] = useState<StakeMode>("ez_mode");
  const [currency, setCurrency] = useState<string>("EUR");
  const [payoutRule, setPayoutRule] = useState<PayoutRule>(initialPreset.defaults.payoutRule);
  const [durationWeeks, setDurationWeeks] = useState<number>(initialPreset.defaults.durationWeeks);
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [penaltyEur, setPenaltyEur] = useState<number>(
    Math.round(initialPreset.defaults.penaltyCents / 100)
  );
  const [monthlyCapEur, setMonthlyCapEur] = useState<number>(
    Math.round(initialPreset.defaults.rules.maxMonthlyPenaltyCents / 100)
  );
  const [graceDays, setGraceDays] = useState<number>(
    Math.round(initialPreset.defaults.rules.gracePeriodHours / 24)
  );
  const [minWorkouts, setMinWorkouts] = useState<number>(
    initialPreset.defaults.rules.minWorkoutsPerWeek
  );
  const [maxWorkouts, setMaxWorkouts] = useState<number>(
    initialPreset.defaults.rules.maxWorkoutsPerWeek
  );
  const [workoutsPerWeek, setWorkoutsPerWeek] = useState<number>(
    initialPreset.defaults.workoutsPerWeek
  );
  const [myTarget, setMyTarget] = useState<number>(initialPreset.defaults.workoutsPerWeek);
  const [allowedCategories, setAllowedCategories] = useState<WorkoutCategory[]>(
    initialPreset.defaults.rules.allowedCategories ?? ALL_WORKOUT_CATEGORIES
  );
  const [allowedSources, setAllowedSources] = useState<CheckInSource[]>(
    initialPreset.defaults.rules.allowedSources
  );
  const [makeUpWindowWeeks, setMakeUpWindowWeeks] = useState<number>(
    initialPreset.defaults.rules.makeUpWindowWeeks
  );
  const [sickDaysPerYear, setSickDaysPerYear] = useState<number>(
    initialPreset.defaults.rules.sickDaysPerYear
  );
  const [annualFreezeAllowance, setAnnualFreezeAllowance] = useState<number>(
    initialPreset.defaults.rules.annualFreezeAllowance
  );
  const [allowHalfCreditWorkouts, setAllowHalfCreditWorkouts] = useState<boolean>(
    initialPreset.defaults.rules.allowHalfCreditWorkouts
  );
  const [allowCycleRecoveryFlex, setAllowCycleRecoveryFlex] = useState<boolean>(
    initialPreset.defaults.rules.allowCycleRecoveryFlex
  );
  const [requireDay1MirrorPhoto, setRequireDay1MirrorPhoto] = useState<boolean>(
    initialPreset.defaults.rules.requireDay1MirrorPhoto
  );
  const [enableMonthlyMirrorCheckpoints, setEnableMonthlyMirrorCheckpoints] = useState<boolean>(
    initialPreset.defaults.rules.enableMonthlyMirrorCheckpoints
  );
  const [requirePhotoWithApiSync, setRequirePhotoWithApiSync] = useState<boolean>(
    initialPreset.defaults.rules.requirePhotoWithApiSync
  );
  const [charityName, setCharityName] = useState<string>("");
  const [teamLeaderboardOptInDefault, setTeamLeaderboardOptInDefault] = useState<boolean>(false);

  // Mandatory § 356 Abs. 4 BGB consent checkbox for paid LIM contracts
  const [withdrawalConsentChecked, setWithdrawalConsentChecked] = useState<boolean>(false);

  const [rulesHash, setRulesHash] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (id: PresetId) => {
    const p = getPresetById(id);
    setPresetId(p.id);
    setPayoutRule(p.defaults.payoutRule);
    setDurationWeeks(p.defaults.durationWeeks);
    setPenaltyEur(Math.round(p.defaults.penaltyCents / 100));
    setMonthlyCapEur(Math.round(p.defaults.rules.maxMonthlyPenaltyCents / 100));
    setGraceDays(Math.max(7, Math.min(14, Math.round(p.defaults.rules.gracePeriodHours / 24))));
    setMinWorkouts(p.defaults.rules.minWorkoutsPerWeek);
    setMaxWorkouts(p.defaults.rules.maxWorkoutsPerWeek);
    setWorkoutsPerWeek(p.defaults.workoutsPerWeek);
    setMyTarget(p.defaults.workoutsPerWeek);
    setAllowedCategories(p.defaults.rules.allowedCategories ?? ALL_WORKOUT_CATEGORIES);
    setAllowedSources(p.defaults.rules.allowedSources);
    setMakeUpWindowWeeks(p.defaults.rules.makeUpWindowWeeks);
    setSickDaysPerYear(p.defaults.rules.sickDaysPerYear);
    setAnnualFreezeAllowance(p.defaults.rules.annualFreezeAllowance);
    setAllowHalfCreditWorkouts(p.defaults.rules.allowHalfCreditWorkouts);
    setAllowCycleRecoveryFlex(p.defaults.rules.allowCycleRecoveryFlex);
    setRequireDay1MirrorPhoto(p.defaults.rules.requireDay1MirrorPhoto);
    setEnableMonthlyMirrorCheckpoints(p.defaults.rules.enableMonthlyMirrorCheckpoints);
    setRequirePhotoWithApiSync(p.defaults.rules.requirePhotoWithApiSync);
    setTeamLeaderboardOptInDefault(false);
  };

  const effectiveStakeMode: StakeMode =
    stakeMode === "locked_in_mode" && limP2pEnabled ? "locked_in_mode" : "ez_mode";
  const effectivePayoutRule: PayoutRule =
    effectiveStakeMode === "locked_in_mode" &&
    (payoutRule === "group_pot" || payoutRule === "charity")
      ? "low_miss_split"
      : payoutRule;
  const effectiveCurrency = effectiveStakeMode === "locked_in_mode" ? "EUR" : currency;
  const penaltyCents = Math.max(0, Math.round(penaltyEur * 100));
  const maxMonthlyPenaltyCents = Math.min(100000, Math.max(1000, Math.round(monthlyCapEur * 100)));

  const rulesJson: PactRules = useMemo(() => {
    const base = getPresetById(presetId).defaults.rules;
    const clampedMin = Math.max(1, Math.min(7, minWorkouts));
    const clampedMax = Math.max(clampedMin, Math.min(7, maxWorkouts));
    return {
      ...base,
      allowedSources,
      allowedCategories,
      requirePhotoWithApiSync,
      requireDay1MirrorPhoto,
      enableMonthlyMirrorCheckpoints,
      annualFreezeAllowance,
      gracePeriodHours: Math.max(168, Math.min(336, graceDays * 24)),
      limBillingCadence: "monthly",
      ...(effectivePayoutRule === "charity" && charityName.trim()
        ? { charityName: charityName.trim().slice(0, 120) }
        : {}),
      platformFeePct: platformLimFeePct,
      dropOffFeeCents: 0,
      maxMonthlyPenaltyCents,
      allowIndividualTargets: true,
      minWorkoutsPerWeek: clampedMin,
      maxWorkoutsPerWeek: clampedMax,
      makeUpWindowWeeks,
      allowHalfCreditWorkouts,
      sickDaysPerYear,
      allowCycleRecoveryFlex,
      teamLeaderboardOptInDefault,
    };
  }, [
    presetId,
    allowedSources,
    allowedCategories,
    requirePhotoWithApiSync,
    requireDay1MirrorPhoto,
    enableMonthlyMirrorCheckpoints,
    annualFreezeAllowance,
    graceDays,
    effectivePayoutRule,
    charityName,
    platformLimFeePct,
    maxMonthlyPenaltyCents,
    minWorkouts,
    maxWorkouts,
    makeUpWindowWeeks,
    allowHalfCreditWorkouts,
    sickDaysPerYear,
    allowCycleRecoveryFlex,
    teamLeaderboardOptInDefault,
  ]);

  useEffect(() => {
    let active = true;
    computeRulesHashClient({
      title: title || "LOCKDIN Pact",
      stakeMode: effectiveStakeMode,
      payoutRule: effectivePayoutRule,
      durationWeeks,
      workoutsPerWeek,
      penaltyCents,
      currency: effectiveCurrency,
      startDate,
      rulesJson,
    }).then((hash) => {
      if (active) setRulesHash(hash);
    });
    return () => {
      active = false;
    };
  }, [
    title,
    effectiveStakeMode,
    effectivePayoutRule,
    durationWeeks,
    workoutsPerWeek,
    penaltyCents,
    effectiveCurrency,
    startDate,
    rulesJson,
  ]);

  const toggleCategory = (cat: WorkoutCategory) => {
    setAllowedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const toggleSource = (src: CheckInSource) => {
    setAllowedSources((prev) =>
      prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src]
    );
  };

  const maxMonthlyFeeCents = Math.round((maxMonthlyPenaltyCents * platformLimFeePct) / 100);
  const ctaLabel =
    effectiveStakeMode === "locked_in_mode" ? t.newPact.submitPaidBtn : t.newPact.submitFreeBtn;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError(`${t.newPact.pactTitleLabel} (${t.common.required})`);
      return;
    }
    if (allowedCategories.length === 0) {
      setError(t.ui.pact.noCategoryError);
      return;
    }
    if (allowedSources.length === 0) {
      setError(t.ui.pact.noSourceError);
      return;
    }
    if (startDate < todayIso) {
      setError(t.ui.pact.startDateHint);
      return;
    }
    if (effectiveStakeMode === "locked_in_mode" && !withdrawalConsentChecked) {
      setError(t.ui.pact.withdrawalError);
      return;
    }

    const clampedTarget = Math.max(
      rulesJson.minWorkoutsPerWeek,
      Math.min(rulesJson.maxWorkoutsPerWeek, myTarget)
    );

    setSubmitting(true);
    try {
      const res = await fetch("/api/pacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          presetId,
          stakeMode: effectiveStakeMode,
          payoutRule: effectivePayoutRule,
          durationWeeks,
          workoutsPerWeek: Math.max(
            rulesJson.minWorkoutsPerWeek,
            Math.min(rulesJson.maxWorkoutsPerWeek, clampedTarget)
          ),
          penaltyCents,
          currency: effectiveCurrency,
          startDate,
          rules: rulesJson,
          ...(effectiveStakeMode === "locked_in_mode"
            ? {
                orderConfirmation: {
                  ctaLabel,
                  withdrawalConsentChecked: true,
                },
              }
            : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        id?: string;
        pact?: { id?: string };
        message?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }

      const pactId = data?.pact?.id || data?.id;
      if (pactId) {
        if (teamLeaderboardOptInDefault) {
          await fetch(`/api/pacts/${pactId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teamLeaderboardOptIn: true,
              teamLeaderboardConsent: true,
            }),
          }).catch(() => null);
        }
        router.push(`/pacts/${pactId}`);
      } else {
        router.push("/dashboard");
      }
      router.refresh();
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <span className="font-mono-num text-[11px] font-bold uppercase tracking-wider text-[#C8FF00]">
          {t.brand.name} · SHA-256
        </span>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F4F6F8]">
          {t.newPact.title}
        </h1>
        <p className="text-sm text-[#98A2B3]">{t.newPact.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Builder Form */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* 5 Presets Selector */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <h2 className="font-display text-base font-bold text-[#F4F6F8]">
              {t.newPact.presetLabel}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {PACT_PRESETS.map((p) => {
                const selected = presetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={cn(
                      "text-left p-3.5 rounded-[12px] border transition-colors cursor-pointer flex flex-col gap-1",
                      selected
                        ? "bg-[#181B21] border-[#C8FF00]"
                        : "bg-[#0d0f13] border-white/10 hover:border-white/25"
                    )}
                  >
                    <span
                      className={cn(
                        "font-mono-num text-[10px] font-bold",
                        selected ? "text-[#C8FF00]" : "text-[#98A2B3]"
                      )}
                    >
                      {p.code}
                    </span>
                    <span className="text-sm font-bold text-[#F4F6F8]">{p.label[locale]}</span>
                    <span className="text-[11px] text-[#98A2B3] line-clamp-2">
                      {p.tagline[locale]}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Core Identity & Schedule */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="pact-title" className="text-xs font-semibold text-[#F4F6F8]">
                {t.newPact.pactTitleLabel} <span className="text-[#FF5A1F]">*</span>
              </label>
              <input
                id="pact-title"
                type="text"
                required
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.newPact.pactTitlePlaceholder}
                className="input-dark"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-start" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.startDateLabel}
                </label>
                <input
                  id="pact-start"
                  type="date"
                  min={todayIso}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="input-dark font-mono-num"
                />
                <span className="text-[11px] text-[#98A2B3]">{t.ui.pact.startDateHint}</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-duration" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.durationLabel}
                </label>
                <input
                  id="pact-duration"
                  type="number"
                  min={1}
                  max={104}
                  value={durationWeeks}
                  onChange={(e) => setDurationWeeks(Math.max(1, Math.min(104, Number(e.target.value) || 1)))}
                  className="input-dark font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-min-w" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.ui.pact.minWorkoutsLabel}
                </label>
                <input
                  id="pact-min-w"
                  type="number"
                  min={1}
                  max={7}
                  value={minWorkouts}
                  onChange={(e) => {
                    const v = Math.max(1, Math.min(7, Number(e.target.value) || 1));
                    setMinWorkouts(v);
                    if (maxWorkouts < v) setMaxWorkouts(v);
                    if (workoutsPerWeek < v) setWorkoutsPerWeek(v);
                    if (myTarget < v) setMyTarget(v);
                  }}
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-max-w" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.ui.pact.maxWorkoutsLabel}
                </label>
                <input
                  id="pact-max-w"
                  type="number"
                  min={minWorkouts}
                  max={7}
                  value={maxWorkouts}
                  onChange={(e) => {
                    const v = Math.max(minWorkouts, Math.min(7, Number(e.target.value) || minWorkouts));
                    setMaxWorkouts(v);
                    if (workoutsPerWeek > v) setWorkoutsPerWeek(v);
                    if (myTarget > v) setMyTarget(v);
                  }}
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-def-w" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.newPact.workoutsPerWeekLabel}
                </label>
                <input
                  id="pact-def-w"
                  type="number"
                  min={minWorkouts}
                  max={maxWorkouts}
                  value={workoutsPerWeek}
                  onChange={(e) =>
                    setWorkoutsPerWeek(
                      Math.max(minWorkouts, Math.min(maxWorkouts, Number(e.target.value) || minWorkouts))
                    )
                  }
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-my-w" className="text-[11px] font-semibold text-[#C8FF00]">
                  {t.newPact.myTargetLabel}
                </label>
                <input
                  id="pact-my-w"
                  type="number"
                  min={minWorkouts}
                  max={maxWorkouts}
                  value={myTarget}
                  onChange={(e) =>
                    setMyTarget(
                      Math.max(minWorkouts, Math.min(maxWorkouts, Number(e.target.value) || minWorkouts))
                    )
                  }
                  className="input-dark font-mono-num"
                />
              </div>
            </div>
          </section>

          {/* Stake Mode (EZ vs Gated LIM [K-02]) */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <h2 className="font-display text-base font-bold text-[#F4F6F8]">
              {t.newPact.stakeModeLabel}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setStakeMode("ez_mode")}
                className={cn(
                  "text-left p-4 rounded-[12px] border transition-colors cursor-pointer flex flex-col gap-1.5",
                  effectiveStakeMode === "ez_mode"
                    ? "bg-[#181B21] border-[#C8FF00]"
                    : "bg-[#0d0f13] border-white/10"
                )}
              >
                <span className="font-mono-num text-[10px] font-bold text-[#C8FF00]">
                  EZ-MODE · €0 FEE
                </span>
                <span className="text-sm font-bold text-[#F4F6F8]">{t.newPact.ezModeName}</span>
                <span className="text-xs text-[#98A2B3] leading-relaxed">
                  {t.newPact.ezModeDesc}
                </span>
              </button>

              <button
                type="button"
                disabled={!limP2pEnabled}
                onClick={() => {
                  if (limP2pEnabled) {
                    setStakeMode("locked_in_mode");
                    setCurrency("EUR");
                    if (payoutRule === "group_pot" || payoutRule === "charity") {
                      setPayoutRule("low_miss_split");
                    }
                  }
                }}
                className={cn(
                  "text-left p-4 rounded-[12px] border transition-colors flex flex-col gap-1.5",
                  !limP2pEnabled
                    ? "bg-[#0d0f13] border-white/[0.06] opacity-65 cursor-not-allowed"
                    : effectiveStakeMode === "locked_in_mode"
                      ? "bg-[#181B21] border-[#FF5A1F] cursor-pointer"
                      : "bg-[#0d0f13] border-white/10 hover:border-white/25 cursor-pointer"
                )}
              >
                <span className="font-mono-num text-[10px] font-bold text-[#FF5A1F] flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  {!limP2pEnabled ? t.ui.pact.limGatedBadge : `LIM · +${platformLimFeePct}% FEE`}
                </span>
                <span className="text-sm font-bold text-[#F4F6F8]">{t.newPact.limModeName}</span>
                <span className="text-xs text-[#98A2B3] leading-relaxed">
                  {t.newPact.limModeDesc}
                </span>
              </button>
            </div>

            {!limP2pEnabled && (
              <div className="surface-elevated p-3.5 border border-[#FF5A1F]/35 flex items-start gap-2.5 text-xs text-[#98A2B3]">
                <AlertTriangle className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
                <span className="leading-relaxed">{t.newPact.limDisabledNotice}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-penalty" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.penaltyPerMissLabel}
                </label>
                <input
                  id="pact-penalty"
                  type="number"
                  min={0}
                  max={250}
                  value={penaltyEur}
                  onChange={(e) => setPenaltyEur(Math.max(0, Math.min(250, Number(e.target.value) || 0)))}
                  className="input-dark font-mono-num"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-cap" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.monthlyCapLabel}
                </label>
                <input
                  id="pact-cap"
                  type="number"
                  min={10}
                  max={1000}
                  value={monthlyCapEur}
                  onChange={(e) =>
                    setMonthlyCapEur(Math.max(10, Math.min(1000, Number(e.target.value) || 10)))
                  }
                  className="input-dark font-mono-num"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-currency" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.ui.pact.currencyLabel}
                </label>
                <select
                  id="pact-currency"
                  disabled={effectiveStakeMode === "locked_in_mode"}
                  value={effectiveCurrency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="input-dark font-mono-num"
                >
                  {EZ_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {effectiveStakeMode === "locked_in_mode" && (
                  <span className="text-[10px] text-[#98A2B3]">{t.ui.pact.limCurrencyNote}</span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-payout" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.payoutRuleLabel}
                </label>
                <select
                  id="pact-payout"
                  value={effectivePayoutRule}
                  onChange={(e) => setPayoutRule(e.target.value as PayoutRule)}
                  className="input-dark text-xs"
                >
                  <option value="low_miss_split">{t.newPact.payoutRules.low_miss_split}</option>
                  <option value="tie_breaker_workouts">
                    {t.newPact.payoutRules.tie_breaker_workouts}
                  </option>
                  <option
                    value="group_pot"
                    disabled={effectiveStakeMode === "locked_in_mode"}
                  >
                    {t.newPact.payoutRules.group_pot}
                  </option>
                  <option
                    value="charity"
                    disabled={effectiveStakeMode === "locked_in_mode"}
                  >
                    {t.newPact.payoutRules.charity}
                  </option>
                </select>
                {effectiveStakeMode === "locked_in_mode" && (
                  <span className="text-[10px] text-[#98A2B3]">
                    {locale === "de"
                      ? "Im Locked-In Mode sind Gruppenkasse und Spende deaktiviert (nur Low-Miss-Split & Tie-Breaker)."
                      : "Group Pot and Charity are disabled in Locked-In Mode (only Low-Miss Split & Tie-Breaker are supported)."}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-grace" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.gracePeriodLabel}
                </label>
                <input
                  id="pact-grace"
                  type="number"
                  min={7}
                  max={14}
                  value={graceDays}
                  onChange={(e) => setGraceDays(Math.max(7, Math.min(14, Number(e.target.value) || 7)))}
                  className="input-dark font-mono-num"
                />
              </div>
            </div>

            {effectivePayoutRule === "charity" && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-charity" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.newPact.charityNameLabel}
                </label>
                <input
                  id="pact-charity"
                  type="text"
                  maxLength={120}
                  value={charityName}
                  onChange={(e) => setCharityName(e.target.value)}
                  className="input-dark"
                />
              </div>
            )}

            <div className="flex items-start gap-2 text-xs text-[#98A2B3] bg-[#0d0f13] p-3 rounded-lg border border-white/[0.06]">
              <ShieldCheck className="w-4 h-4 text-[#C8FF00] shrink-0 mt-0.5" />
              <span>{t.newPact.noDropOffNotice}</span>
            </div>
          </section>

          {/* 10 Configurable Sport Categories */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#F4F6F8]">
                {t.newPact.sportsLabel}
              </h2>
              <button
                type="button"
                onClick={() => setAllowedCategories(ALL_WORKOUT_CATEGORIES)}
                className="text-xs text-[#C8FF00] hover:underline cursor-pointer"
              >
                {t.ui.pact.allowAllBtn}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {WORKOUT_CATEGORIES.map((cat) => {
                const active = allowedCategories.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className={cn(
                      "text-left p-3 rounded-[10px] border transition-colors cursor-pointer flex flex-col gap-1",
                      active
                        ? "bg-[#181B21] border-[#C8FF00]/75"
                        : "bg-[#0d0f13] border-white/[0.08] opacity-70 hover:opacity-100"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#F4F6F8]">{cat.label[locale]}</span>
                      <span
                        className={cn(
                          "w-2.5 h-2.5 rounded-full shrink-0",
                          active ? "bg-[#C8FF00]" : "bg-white/15"
                        )}
                      />
                    </div>
                    <span className="font-mono-num text-[10px] text-[#C8FF00]">
                      {cat.ruleHint[locale]}
                    </span>
                    {cat.proofHint && (
                      <span className="text-[10px] text-[#98A2B3] leading-snug flex items-start gap-1">
                        <Info className="w-3 h-3 shrink-0 mt-0.5" />
                        {cat.proofHint[locale]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Sources & Recovery / Anti-Cheat Clauses */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <h2 className="font-display text-base font-bold text-[#F4F6F8]">
              {t.newPact.sourcesLabel}
            </h2>
            <div className="flex flex-wrap gap-2">
              {ALL_SOURCES.map((src) => {
                const active = allowedSources.includes(src);
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => toggleSource(src)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg border font-mono-num text-xs font-semibold transition-colors cursor-pointer",
                      active
                        ? "bg-[#C8FF00]/12 border-[#C8FF00] text-[#C8FF00]"
                        : "bg-[#0d0f13] border-white/10 text-[#98A2B3]"
                    )}
                  >
                    {t.newPact.sources[src]}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-makeup" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.newPact.makeUpWindowLabel}
                </label>
                <input
                  id="pact-makeup"
                  type="number"
                  min={0}
                  max={8}
                  value={makeUpWindowWeeks}
                  onChange={(e) =>
                    setMakeUpWindowWeeks(Math.max(0, Math.min(8, Number(e.target.value) || 0)))
                  }
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-sick" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.newPact.sickDaysLabel}
                </label>
                <input
                  id="pact-sick"
                  type="number"
                  min={0}
                  max={30}
                  value={sickDaysPerYear}
                  onChange={(e) =>
                    setSickDaysPerYear(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                  }
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pact-freeze" className="text-[11px] font-semibold text-[#98A2B3]">
                  {t.newPact.freezeAllowanceLabel}
                </label>
                <input
                  id="pact-freeze"
                  type="number"
                  min={0}
                  max={12}
                  value={annualFreezeAllowance}
                  onChange={(e) =>
                    setAnnualFreezeAllowance(Math.max(0, Math.min(12, Number(e.target.value) || 0)))
                  }
                  className="input-dark font-mono-num"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2.5 pt-2 text-xs text-[#F4F6F8]">
              {[
                {
                  checked: allowHalfCreditWorkouts,
                  set: setAllowHalfCreditWorkouts,
                  label: t.newPact.halfCreditToggle,
                },
                {
                  checked: allowCycleRecoveryFlex,
                  set: setAllowCycleRecoveryFlex,
                  label: t.newPact.flexToggle,
                },
                {
                  checked: requirePhotoWithApiSync,
                  set: setRequirePhotoWithApiSync,
                  label: t.newPact.photoWithApiToggle,
                },
                {
                  checked: requireDay1MirrorPhoto,
                  set: setRequireDay1MirrorPhoto,
                  label: t.newPact.day1MirrorToggle,
                },
                {
                  checked: enableMonthlyMirrorCheckpoints,
                  set: setEnableMonthlyMirrorCheckpoints,
                  label: t.newPact.monthlyMirrorToggle,
                },
                {
                  checked: teamLeaderboardOptInDefault,
                  set: setTeamLeaderboardOptInDefault,
                  label: t.newPact.teamLeaderboardDefaultLabel,
                },
              ].map((toggle) => (
                <label key={toggle.label} className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={toggle.checked}
                    onChange={(e) => toggle.set(e.target.checked)}
                    className="mt-0.5 accent-[#C8FF00] w-4 h-4 shrink-0"
                  />
                  <span className="leading-snug">{toggle.label}</span>
                </label>
              ))}
            </div>
          </section>
        </div>

        {/* Right Sticky Contract Preview + § 312j Button-Lösung */}
        <div className="lg:col-span-5 lg:sticky lg:top-20 flex flex-col gap-4">
          <PactContractCard
            title={title}
            stakeMode={effectiveStakeMode}
            payoutRule={effectivePayoutRule}
            durationWeeks={durationWeeks}
            workoutsPerWeek={workoutsPerWeek}
            penaltyCents={penaltyCents}
            currency={effectiveCurrency}
            startDate={startDate}
            rulesJson={rulesJson}
            rulesHash={rulesHash}
            mode="preview"
          />

          {/* CRITICAL [K-03 / K-04]: Mandatory § 312j Abs. 3 & 4 BGB Order Summary above LIM CTA */}
          {effectiveStakeMode === "locked_in_mode" && (
            <section
              aria-label={t.newPact.orderSummaryTitle}
              className="surface-panel p-5 border-[#FF5A1F]/45 flex flex-col gap-3"
            >
              <h3 className="font-mono-num text-xs font-bold uppercase tracking-wider text-[#FF5A1F]">
                {t.newPact.orderSummaryTitle}
              </h3>
              <dl className="flex flex-col gap-2 text-xs text-[#98A2B3]">
                <div className="flex justify-between gap-2">
                  <dt>{t.newPact.orderGrossLabel}</dt>
                  <dd className="font-mono-num font-bold text-[#F4F6F8]">
                    {formatMoney(maxMonthlyPenaltyCents, "EUR", locale)} ({t.common.inclVat})
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.newPact.orderFeeLabel}</dt>
                  <dd className="font-mono-num font-semibold text-[#FF5A1F]">
                    +{platformLimFeePct}% (max {formatMoney(maxMonthlyFeeCents, "EUR", locale)}/mo)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.newPact.orderMonthlyCapLabel}</dt>
                  <dd className="font-mono-num font-bold text-[#F4F6F8]">
                    {formatMoney(maxMonthlyPenaltyCents + maxMonthlyFeeCents, "EUR", locale)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.newPact.orderTermLabel}</dt>
                  <dd className="text-right text-[#F4F6F8]">
                    {durationWeeks} {t.common.weeks} · {t.newPact.orderTermValue}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.newPact.orderPartnerLabel}</dt>
                  <dd className="text-right text-[#F4F6F8] font-medium">{operatorName}</dd>
                </div>
              </dl>
              <p className="text-[11px] text-[#98A2B3] leading-relaxed border-t border-white/[0.06] pt-2">
                {t.ui.pact.feeFormulaNote}
              </p>

              <label className="flex items-start gap-2.5 text-xs text-[#F4F6F8] leading-relaxed cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={withdrawalConsentChecked}
                  onChange={(e) => setWithdrawalConsentChecked(e.target.checked)}
                  required
                  className="mt-0.5 accent-[#FF5A1F] w-4 h-4 shrink-0"
                />
                <span>{t.newPact.withdrawalCheckbox}</span>
              </label>
            </section>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs text-[#FF5A1F] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className={cn(
              "w-full py-3.5 text-sm sm:text-base",
              effectiveStakeMode === "locked_in_mode" ? "btn-danger" : "btn-volt"
            )}
          >
            <span>{submitting ? t.ui.pact.creating : ctaLabel}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
