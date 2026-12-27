"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, ShieldCheck, Users } from "lucide-react";
import type { PactRules, PayoutRule, StakeMode } from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney } from "@/lib/format";
import { PactContractCard } from "./PactContractCard";

export interface JoinPactClientProps {
  pact: {
    id: string;
    title: string;
    stakeMode: StakeMode;
    payoutRule: PayoutRule;
    status: string;
    durationWeeks: number;
    workoutsPerWeek: number;
    penaltyCents: number;
    currency: string;
    startDate: string;
    rulesJson: PactRules;
    rulesHash: string;
    inviteCode: string;
    creatorName: string;
    memberCount: number;
    groupPassSponsored: boolean;
  };
  isAuthenticated: boolean;
  isAlreadyMember: boolean;
  limP2pEnabled: boolean;
  operatorName: string;
}

export function JoinPactClient({
  pact,
  isAuthenticated,
  isAlreadyMember,
  limP2pEnabled,
  operatorName,
}: JoinPactClientProps) {
  const router = useRouter();
  const { locale, t } = useI18n();

  const minTarget = pact.rulesJson.minWorkoutsPerWeek || 1;
  const maxTarget = pact.rulesJson.maxWorkoutsPerWeek || pact.workoutsPerWeek;
  const initialTarget = Math.max(minTarget, Math.min(maxTarget, pact.workoutsPerWeek));

  const [target, setTarget] = useState<number>(initialTarget);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [teamLeaderboardConsent, setTeamLeaderboardConsent] = useState(false);
  const [withdrawalConsentChecked, setWithdrawalConsentChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLim = pact.stakeMode === "locked_in_mode";
  const feeCents = Math.round(
    (pact.rulesJson.maxMonthlyPenaltyCents * pact.rulesJson.platformFeePct) / 100
  );
  const ctaLabel = isLim ? t.joinPact.joinPaidBtn : t.joinPact.joinFreeBtn;
  const nextUrl = `/join/${encodeURIComponent(pact.inviteCode)}`;

  const handleJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!consentAccepted) {
      setError(t.ui.pact.consentError);
      return;
    }
    if (isLim && !withdrawalConsentChecked) {
      setError(t.ui.pact.withdrawalError);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/join/${encodeURIComponent(pact.inviteCode)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetWorkoutsPerWeek: target,
          acceptedRulesHash: pact.rulesHash,
          ...(isLim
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
        message?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }

      if (teamLeaderboardConsent) {
        await fetch(`/api/pacts/${pact.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamLeaderboardConsent: true }),
        }).catch(() => null);
      }

      router.push(`/pacts/${pact.id}`);
      router.refresh();
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[var(--accent-volt-text)]">
            {t.ui.pact.inviteCodeBadge}: {pact.inviteCode}
          </span>
          <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
            <Users className="w-3.5 h-3.5" />
            {pact.memberCount} {t.ui.pact.membersJoinedLabel} · {t.ui.pact.creatorLabel}:{" "}
            <strong className="text-[var(--text-primary)]">{pact.creatorName}</strong>
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[var(--text-primary)]">
          {t.joinPact.title}: {pact.title}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t.joinPact.subtitle}</p>
      </div>

      {pact.groupPassSponsored && (
        <div className="surface-panel p-4 border-[var(--accent-volt-border)] flex items-center gap-2.5 text-xs sm:text-sm text-[var(--text-primary)]">
          <ShieldCheck className="w-5 h-5 text-[var(--accent-volt-text)] shrink-0" />
          <span>{t.joinPact.groupPassSponsored}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <PactContractCard
            title={pact.title}
            stakeMode={pact.stakeMode}
            payoutRule={pact.payoutRule}
            durationWeeks={pact.durationWeeks}
            workoutsPerWeek={pact.workoutsPerWeek}
            penaltyCents={pact.penaltyCents}
            currency={pact.currency}
            startDate={pact.startDate}
            rulesJson={pact.rulesJson}
            rulesHash={pact.rulesHash}
            mode="locked"
          />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-4">
          {isAlreadyMember ? (
            <div className="surface-panel p-6 border-[var(--accent-volt-border)] flex flex-col gap-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
                <p className="text-sm text-[var(--text-primary)]">{t.joinPact.alreadyMember}</p>
              </div>
              <Link href={`/pacts/${pact.id}`} className="btn-volt w-full text-sm">
                <span>{t.ui.pact.openWarRoomBtn}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ) : !isAuthenticated ? (
            <div className="surface-panel p-6 flex flex-col gap-4">
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{t.joinPact.subtitle}</p>
              <Link
                href={`/register?next=${encodeURIComponent(nextUrl)}`}
                className="btn-volt w-full text-sm py-3"
              >
                <span>{t.ui.pact.registerToJoin}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href={`/login?next=${encodeURIComponent(nextUrl)}`}
                className="btn-ghost w-full text-sm py-2.5"
              >
                {t.ui.pact.loginToJoin}
              </Link>
            </div>
          ) : (
            <form onSubmit={handleJoin} noValidate className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label htmlFor="join-target" className="text-xs font-semibold text-[var(--text-primary)]">
                  {t.joinPact.targetLabel}{" "}
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    ({minTarget}–{maxTarget}x / {t.common.week})
                  </span>
                </label>
                <div className="flex items-center gap-3">
                  <input
                    id="join-target"
                    type="range"
                    min={minTarget}
                    max={maxTarget}
                    disabled={!pact.rulesJson.allowIndividualTargets || minTarget === maxTarget}
                    value={target}
                    onChange={(e) => setTarget(Number(e.target.value))}
                    className="flex-1 accent-[var(--accent-volt-text)]"
                  />
                  <span className="font-mono-num text-xl font-bold text-[var(--accent-volt-text)] w-12 text-right">
                    {target}x
                  </span>
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  required
                  className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
                />
                <span>{t.joinPact.consentLabel}</span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={teamLeaderboardConsent}
                  onChange={(e) => setTeamLeaderboardConsent(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
                />
                <span>{t.joinPact.teamLeaderboardConsent}</span>
              </label>

              {/* § 312j + § 356 Abs. 4 Order Summary if LIM */}
              {isLim && (
                <div className="surface-elevated p-4 border border-[var(--accent-orange-border)] flex flex-col gap-3">
                  <h2 className="font-mono-num text-[11px] font-bold uppercase text-[var(--accent-orange)]">
                    {t.joinPact.orderSummaryTitle}
                  </h2>
                  <dl className="flex flex-col gap-1.5 text-xs text-[var(--text-secondary)]">
                    <div className="flex justify-between gap-2">
                      <dt>{t.newPact.orderGrossLabel}</dt>
                      <dd className="font-mono-num font-bold text-[var(--text-primary)]">
                        {formatMoney(pact.rulesJson.maxMonthlyPenaltyCents, "EUR", locale)} (
                        {t.common.inclVat})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>{t.newPact.orderFeeLabel}</dt>
                      <dd className="font-mono-num font-semibold text-[var(--accent-orange)]">
                        +{pact.rulesJson.platformFeePct}% (max {formatMoney(feeCents, "EUR", locale)}/mo)
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>{t.joinPact.orderPartnerLabel}</dt>
                      <dd className="text-right text-[var(--text-primary)] font-medium">{operatorName}</dd>
                    </div>
                  </dl>
                  <label className="flex items-start gap-2 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer pt-1 border-t border-[var(--border-subtle)]">
                    <input
                      type="checkbox"
                      checked={withdrawalConsentChecked}
                      onChange={(e) => setWithdrawalConsentChecked(e.target.checked)}
                      required
                      className="mt-0.5 accent-[var(--accent-orange)] w-4 h-4 shrink-0"
                    />
                    <span>{t.joinPact.withdrawalCheckbox}</span>
                  </label>
                </div>
              )}

              {isLim && !limP2pEnabled && (
                <div className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3 text-xs text-[var(--accent-orange)]">
                  {t.newPact.limDisabledNotice}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3 text-xs text-[var(--accent-orange)] flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || (isLim && !limP2pEnabled)}
                className={cn(
                  "w-full py-3 text-sm",
                  isLim ? "btn-danger" : "btn-volt"
                )}
              >
                <span>{submitting ? t.ui.pact.joining : ctaLabel}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
