"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileWarning,
  Image as ImageIcon,
  PauseCircle,
  Play,
  Plus,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Trophy,
  X,
} from "lucide-react";
import type { FreezeType } from "@/db/schema";
import type { PactWarRoomView } from "@/lib/pact-loader";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import { WeekMatrix } from "./WeekMatrix";
import { CheckInModal } from "./CheckInModal";
import { StrengthProgressionChart } from "./StrengthProgressionChart";
import { TimeCapsulePanel } from "./TimeCapsulePanel";
import { PactContractCard } from "./PactContractCard";

type TabId =
  | "matrix"
  | "feed"
  | "freezes"
  | "capsule"
  | "strength"
  | "settlements"
  | "rules";

export interface WarRoomClientProps {
  data: PactWarRoomView;
  viewerUserId: string;
  workoutMediaUrls: Record<string, string>;
  mirrorMediaUrls: Record<string, string>;
  cycleRecoveryOptIn: boolean;
  publicShamePhotosEnabled: boolean;
  userPublicShamePhotosOptIn: boolean;
  openCheckInInitially?: boolean;
}

export function WarRoomClient({
  data,
  viewerUserId,
  workoutMediaUrls,
  mirrorMediaUrls,
  cycleRecoveryOptIn,
  publicShamePhotosEnabled,
  userPublicShamePhotosOptIn,
  openCheckInInitially = false,
}: WarRoomClientProps) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { pact, viewerMember, members, workouts, freezes, evaluations, ezSettlements, mirrorSnapshots, settlement, monthlyRecap } =
    data;

  const [tab, setTab] = useState<TabId>("matrix");
  const [checkInOpen, setCheckInOpen] = useState(openCheckInInitially);
  const [attachWorkout, setAttachWorkout] = useState<{
    id: string;
    title: string;
    workoutCategory: string;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [recapCopied, setRecapCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Appeal inline state
  const [appealWorkoutId, setAppealWorkoutId] = useState<string | null>(null);
  const [appealNote, setAppealNote] = useState("");

  // Freeze request form
  const [freezeType, setFreezeType] = useState<FreezeType>("vacation");
  const [freezeWeek, setFreezeWeek] = useState<number>(pact.currentWeekIndex);
  const [freezeDuration, setFreezeDuration] = useState<number>(1);
  const [freezeReason, setFreezeReason] = useState<string>("");

  // EZ settlement decline inline state (private to sender/recipient only [H-03])
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");

  const memberById = useMemo(
    () => new Map(members.map((m) => [m.userId, m])),
    [members]
  );

  const isCreator = viewerMember.role === "creator" || pact.creatorId === viewerUserId;
  const activeMembers = members.filter((m) => m.status !== "withdrawn");
  const consentedCount = activeMembers.filter((m) => m.teamLeaderboardConsent).length;
  const isLim = pact.stakeMode === "locked_in_mode";
  const is1v1Lim = isLim && activeMembers.length <= 2;

  const openMakeUpUnits = useMemo(
    () =>
      data.makeUpCredits
        .filter((m) => m.userId === viewerUserId && m.status === "open")
        .reduce((sum, m) => sum + m.creditUnits, 0),
    [data.makeUpCredits, viewerUserId]
  );

  const refresh = () => router.refresh();

  const handleCopyInvite = async () => {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/join/${encodeURIComponent(pact.inviteCode)}`
        : `/join/${encodeURIComponent(pact.inviteCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyRecap = async () => {
    try {
      await navigator.clipboard.writeText(monthlyRecap.whatsappShareText);
      setRecapCopied(true);
      setTimeout(() => setRecapCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const runAction = async (key: string, fn: () => Promise<Response>) => {
    setActionError(null);
    setBusyAction(key);
    try {
      const res = await fn();
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setActionError(body?.message || body?.error || t.common.errorGeneric);
        return false;
      }
      refresh();
      return true;
    } catch {
      setActionError(t.common.networkError);
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartPact = () =>
    runAction("start", () => fetch(`/api/pacts/${pact.id}/start`, { method: "POST" }));

  const handleVoteWorkout = (workoutId: string, vote: "approve" | "veto") =>
    runAction(`vote-${workoutId}`, () =>
      fetch(`/api/workouts/${workoutId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote }),
      })
    );

  const handleAppealSubmit = async (workoutId: string) => {
    const ok = await runAction(`appeal-${workoutId}`, () =>
      fetch(`/api/workouts/${workoutId}/appeal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appealNote: appealNote.trim() }),
      })
    );
    if (ok) {
      setAppealWorkoutId(null);
      setAppealNote("");
    }
  };

  const handleFreezeSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const ok = await runAction("freeze-create", () =>
      fetch(`/api/pacts/${pact.id}/freezes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: freezeType,
          weekIndex: freezeWeek,
          durationWeeks: freezeDuration,
          reason: freezeReason.trim() || undefined,
        }),
      })
    );
    if (ok) setFreezeReason("");
  };

  const handleFreezeVote = (freezeId: string, vote: "approve" | "reject") =>
    runAction(`fvote-${freezeId}`, () =>
      fetch(`/api/freezes/${freezeId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote }),
      })
    );

  const handleMarkEzPaid = (toUserId: string, amountCents: number) =>
    runAction(`ez-mark-${toUserId}`, () =>
      fetch(`/api/pacts/${pact.id}/ez-settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toUserId,
          amountCents,
        }),
      })
    );

  const handleConfirmEz = (
    settlementId: string,
    action: "confirm" | "decline",
    reason?: string
  ) =>
    runAction(`ez-act-${settlementId}`, async () => {
      const res = await fetch(`/api/pacts/${pact.id}/ez-settle`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settlementId,
          action,
          ...(reason ? { declineReason: reason } : {}),
        }),
      });
      if (res.ok && action === "decline") {
        setDecliningId(null);
        setDeclineReason("");
      }
      return res;
    });

  const handleToggleLeaderboardConsent = (nextVal: boolean) =>
    runAction("lb-consent", () =>
      fetch(`/api/pacts/${pact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamLeaderboardConsent: nextVal }),
      })
    );

  const handleRunSettlement = () =>
    runAction("settle", () =>
      fetch(`/api/pacts/${pact.id}/payout`, { method: "POST" })
    );

  const formatFreezeLabel = (freeze: PactWarRoomView["freezes"][number]) => {
    // CRITICAL [H-03]: Peer-visible `flex` / `sick_credit` always serialize as `"pause"`.
    if (freeze.type === "pause" || freeze.displayType === "pause") {
      return t.warRoom.neutralPauseLabel;
    }
    if (freeze.type === "vacation") return t.warRoom.freezeVacation;
    if (freeze.type === "sick_vote") return t.warRoom.freezeSickVote;
    if (freeze.type === "medical_hold") return t.ui.warRoom.medicalHoldLabel;
    if (freeze.type === "sick_credit") return t.ui.warRoom.sickCreditLabel;
    return t.warRoom.freezeFlex;
  };

  const workoutStatusBadge = (status: string) => {
    if (status === "verified")
      return { label: t.ui.warRoom.verifiedBadge, cls: "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]" };
    if (status === "pending_photo")
      return { label: t.ui.warRoom.pendingPhotoBadge, cls: "bg-[#FF5A1F]/12 border-[#FF5A1F]/40 text-[#FF5A1F]" };
    if (status === "disputed")
      return { label: t.ui.warRoom.disputedBadge, cls: "bg-[#FF5A1F]/15 border-[#FF5A1F]/50 text-[#FF5A1F]" };
    if (status === "voided")
      return { label: t.ui.warRoom.voidedBadge, cls: "bg-white/5 border-white/10 text-[#667085]" };
    return { label: t.ui.warRoom.pendingApprovalBadge, cls: "bg-[#181B21] border-white/15 text-[#98A2B3]" };
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[#181B21] border border-white/10 text-[#C8FF00] uppercase">
              {pact.status}
            </span>
            <span
              className={cn(
                "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                isLim
                  ? "bg-[#FF5A1F]/12 border-[#FF5A1F]/40 text-[#FF5A1F]"
                  : "bg-[#181B21] border-white/10 text-[#98A2B3]"
              )}
            >
              {isLim ? "LOCKED-IN-MODE" : "EZ-MODE · FREE"}
            </span>
            <span className="font-mono-num text-xs text-[#98A2B3]">
              {pact.durationWeeks}W · {formatShortDate(pact.startDate, locale)}
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F4F6F8] break-words">
            {pact.title}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#98A2B3]">
            <span className="font-mono-num">
              {t.warRoom.makeUpBankLabel}:{" "}
              <strong className="text-[#F4F6F8]">
                {(openMakeUpUnits / 2).toFixed(1).replace(/\.0$/, "")}
              </strong>
            </span>
            <span>·</span>
            <span className="font-mono-num">
              {t.newPact.penaltyPerMissLabel.replace(" (€)", "")}:{" "}
              <strong className="text-[#FF5A1F]">
                {formatMoney(pact.penaltyCents, pact.currency, locale)}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="surface-panel px-4 py-2.5 flex flex-col items-end">
            <span className="font-mono-num text-[10px] uppercase text-[#98A2B3]">
              {isLim ? t.ui.warRoom.realizedPotLabel : t.ui.warRoom.theoreticalPotLabel}
            </span>
            <span className="font-mono-num text-2xl font-bold text-[#FF5A1F]">
              {formatMoney(settlement.distributablePotCents, pact.currency, locale)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleCopyInvite}
            className="btn-ghost text-xs py-2.5 px-3.5"
          >
            {inviteCopied ? <Check className="w-3.5 h-3.5 text-[#C8FF00]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{inviteCopied ? t.ui.warRoom.inviteCopied : t.ui.warRoom.copyInviteBtn}</span>
          </button>

          {pact.status === "active" && (
            <button
              type="button"
              onClick={() => {
                setAttachWorkout(null);
                setCheckInOpen(true);
              }}
              className="btn-volt text-xs py-2.5 px-4"
            >
              <Plus className="w-4 h-4" />
              <span>{t.ui.warRoom.logWorkoutBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* Recruiting banner */}
      {pact.status === "recruiting" && (
        <div className="surface-panel p-4 border-[#C8FF00]/35 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs sm:text-sm text-[#F4F6F8]">{t.ui.warRoom.recruitingBanner}</p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <code className="font-mono-num text-xs px-2.5 py-1.5 rounded bg-[#090A0C] border border-white/10 text-[#C8FF00]">
              {pact.inviteCode}
            </code>
            {isCreator && (
              <button
                type="button"
                disabled={busyAction === "start"}
                onClick={handleStartPact}
                className="btn-volt text-xs py-2 px-4"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {busyAction === "start"
                    ? t.ui.warRoom.startingPact
                    : t.ui.warRoom.startPactBtn}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs sm:text-sm text-[#FF5A1F] flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-[#FF5A1F] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="matrix-scroll overflow-x-auto border-b border-white/10 pb-2">
        <div className="flex items-center gap-1.5 min-w-max">
          {(
            [
              { id: "matrix", label: t.ui.warRoom.tabMatrix },
              { id: "feed", label: `${t.ui.warRoom.tabFeed} (${workouts.length})` },
              { id: "freezes", label: t.ui.warRoom.tabFreezes },
              { id: "capsule", label: t.ui.warRoom.tabCapsule },
              { id: "strength", label: t.ui.warRoom.tabStrength },
              { id: "settlements", label: t.ui.warRoom.tabSettlements },
              { id: "rules", label: t.ui.warRoom.tabRules },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap",
                tab === item.id
                  ? "bg-[#181B21] text-[#C8FF00] border border-[#C8FF00]/40"
                  : "text-[#98A2B3] hover:text-[#F4F6F8] hover:bg-white/5 border border-transparent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* MATRIX TAB */}
      {tab === "matrix" && (
        <div className="flex flex-col gap-5">
          <WeekMatrix
            pact={pact}
            members={members}
            evaluations={evaluations}
            workouts={workouts}
            freezes={freezes}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Monthly Recap Card */}
            <div className="surface-panel p-5 lg:col-span-2 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-[#C8FF00]" />
                  <h2 className="font-display text-base font-bold text-[#F4F6F8]">
                    {t.warRoom.recapTitle} · {t.ui.warRoom.blockLabel} {monthlyRecap.blockNumber}
                  </h2>
                </div>
                <span className="font-mono-num text-xs text-[#98A2B3]">
                  W{monthlyRecap.startWeekIndex + 1}–W{monthlyRecap.endWeekIndex + 1}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="surface-elevated p-3">
                  <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                    {t.ui.warRoom.completionLabel}
                  </span>
                  <span className="font-mono-num text-2xl font-bold text-[#C8FF00]">
                    {monthlyRecap.viewerCompletionPct}%
                  </span>
                </div>
                <div className="surface-elevated p-3">
                  <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                    {t.ui.warRoom.rankLabel}
                  </span>
                  <span className="font-mono-num text-2xl font-bold text-[#F4F6F8]">
                    #{monthlyRecap.viewerRank}
                    <span className="text-sm text-[#98A2B3]">
                      /{monthlyRecap.totalRankedMembers}
                    </span>
                  </span>
                </div>
                <div className="surface-elevated p-3">
                  <span className="text-[10px] font-mono-num uppercase text-[#98A2B3] block">
                    {t.ui.warRoom.completedColumn}
                  </span>
                  <span className="font-mono-num text-2xl font-bold text-[#F4F6F8]">
                    {monthlyRecap.viewerCompletedWorkouts}/{monthlyRecap.viewerTargetWorkouts}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyRecap}
                  className="btn-ghost text-xs py-2 px-3.5"
                >
                  {recapCopied ? (
                    <Check className="w-3.5 h-3.5 text-[#C8FF00]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{recapCopied ? t.ui.warRoom.recapCopied : t.ui.warRoom.copyRecap}</span>
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(monthlyRecap.whatsappShareText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-volt text-xs py-2 px-4"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{t.warRoom.shareWhatsappBtn}</span>
                </a>
              </div>
            </div>

            {/* Unanimous Team Leaderboard Opt-In [M-04] */}
            <div className="surface-panel p-5 flex flex-col gap-3">
              <h2 className="font-display text-sm font-bold text-[#F4F6F8]">
                {t.leaderboard.title}
              </h2>
              <label className="flex items-start gap-2.5 text-xs text-[#F4F6F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={viewerMember.teamLeaderboardConsent}
                  disabled={busyAction === "lb-consent"}
                  onChange={(e) => handleToggleLeaderboardConsent(e.target.checked)}
                  className="mt-0.5 accent-[#C8FF00] w-4 h-4 shrink-0"
                />
                <span className="leading-relaxed">{t.warRoom.teamLeaderboardToggle}</span>
              </label>
              <div className="surface-elevated p-3 text-xs flex flex-col gap-1">
                <span
                  className={cn(
                    "font-mono-num font-bold",
                    pact.teamLeaderboardUnanimous ? "text-[#C8FF00]" : "text-[#98A2B3]"
                  )}
                >
                  {pact.teamLeaderboardUnanimous
                    ? t.ui.warRoom.unanimousYes
                    : t.ui.warRoom.unanimousNo}
                </span>
                <span className="font-mono-num text-[11px] text-[#98A2B3]">
                  {consentedCount}/{activeMembers.length} {t.ui.warRoom.consentCount}
                </span>
              </div>
              <Link
                href="/cancel"
                className="mt-auto inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF5A1F] hover:underline"
              >
                <FileWarning className="w-3.5 h-3.5" />
                <span>{t.warRoom.leavePactBtn}</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* FEED TAB */}
      {tab === "feed" && (
        <div className="flex flex-col gap-4">
          {is1v1Lim && (
            <div className="surface-elevated p-3.5 border border-[#FF5A1F]/35 flex items-start gap-2 text-xs text-[#98A2B3]">
              <AlertTriangle className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
              <span>{t.ui.warRoom.vetoNotice1v1}</span>
            </div>
          )}

          {workouts.length === 0 ? (
            <div className="surface-panel p-8 text-center text-sm text-[#98A2B3]">
              {t.ui.warRoom.noWorkouts}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {workouts.map((w) => {
                const owner = memberById.get(w.userId);
                const isOwn = w.userId === viewerUserId;
                const badge = workoutStatusBadge(w.status);
                const photoUrl = w.hasPhoto ? workoutMediaUrls[w.id] ?? null : null;

                return (
                  <div
                    key={w.id}
                    className="surface-panel p-4 sm:p-5 flex flex-col gap-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-[#181B21] border border-white/10 font-mono-num text-[11px] font-bold text-[#F4F6F8] flex items-center justify-center shrink-0">
                          {owner?.avatarInitials ?? "LD"}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[#F4F6F8] truncate">
                            {w.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#98A2B3] font-mono-num">
                            <span>{owner?.displayName ?? "Member"}</span>
                            <span>·</span>
                            <span>W{w.weekIndex + 1}</span>
                            <span>·</span>
                            <span>{formatShortDate(w.localDate, locale)}</span>
                            <span>·</span>
                            <span>{w.durationMinutes} min</span>
                            <span>·</span>
                            <span className="uppercase">{w.workoutCategory}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {w.lateGraceProof && (
                          <span className="font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded bg-[#181B21] border border-white/15 text-[#98A2B3]">
                            {t.ui.warRoom.lateBadge}
                          </span>
                        )}
                        <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[#181B21] border border-white/10 text-[#C8FF00]">
                          {(w.creditUnits / 2).toFixed(1)}
                        </span>
                        <span
                          className={cn(
                            "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                            badge.cls
                          )}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    {w.note && <p className="text-xs text-[#98A2B3]">{w.note}</p>}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                      <div className="flex flex-wrap items-center gap-2">
                        {photoUrl && (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(photoUrl)}
                            className="btn-ghost text-xs py-1.5 px-3"
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-[#C8FF00]" />
                            <span>{t.ui.warRoom.viewProof}</span>
                          </button>
                        )}
                        {isOwn && w.status === "pending_photo" && (
                          <button
                            type="button"
                            onClick={() => {
                              setAttachWorkout({
                                id: w.id,
                                title: w.title,
                                workoutCategory: w.workoutCategory,
                              });
                              setCheckInOpen(true);
                            }}
                            className="btn-volt text-xs py-1.5 px-3"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>{t.ui.warRoom.attachPhotoBtn}</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isOwn && w.status !== "voided" && (
                          <>
                            <button
                              type="button"
                              disabled={busyAction === `vote-${w.id}`}
                              onClick={() => handleVoteWorkout(w.id, "approve")}
                              className="btn-ghost text-xs py-1.5 px-3"
                            >
                              <ThumbsUp className="w-3.5 h-3.5 text-[#C8FF00]" />
                              <span>{t.warRoom.approveBtn}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyAction === `vote-${w.id}`}
                              onClick={() => handleVoteWorkout(w.id, "veto")}
                              className="btn-danger text-xs py-1.5 px-3"
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                              <span>{t.warRoom.vetoBtn}</span>
                            </button>
                          </>
                        )}
                        {isOwn && (w.status === "disputed" || w.status === "voided") && (
                          <button
                            type="button"
                            onClick={() =>
                              setAppealWorkoutId(appealWorkoutId === w.id ? null : w.id)
                            }
                            className="btn-ghost text-xs py-1.5 px-3"
                          >
                            {t.warRoom.appealBtn}
                          </button>
                        )}
                      </div>
                    </div>

                    {appealWorkoutId === w.id && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2">
                        <input
                          type="text"
                          value={appealNote}
                          onChange={(e) => setAppealNote(e.target.value)}
                          placeholder={t.warRoom.appealNotePlaceholder}
                          className="input-dark text-xs py-2 flex-1"
                        />
                        <button
                          type="button"
                          onClick={() => handleAppealSubmit(w.id)}
                          disabled={!appealNote.trim() || busyAction === `appeal-${w.id}`}
                          className="btn-volt text-xs py-2 px-4 shrink-0"
                        >
                          {t.warRoom.appealBtn}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* FREEZES / PAUSE / FLEX TAB */}
      {tab === "freezes" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleFreezeSubmit}
            className="surface-panel p-5 lg:col-span-5 flex flex-col gap-4"
          >
            <h2 className="font-display text-base font-bold text-[#F4F6F8] flex items-center gap-2">
              <PauseCircle className="w-4 h-4 text-[#C8FF00]" />
              <span>{t.warRoom.freezeTitle}</span>
            </h2>
            <p className="text-[11px] text-[#98A2B3] leading-relaxed">
              {t.ui.warRoom.freezeNeutralPeerNote}
            </p>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="fr-type" className="text-xs font-semibold text-[#F4F6F8]">
                {t.ui.warRoom.freezeTypeLabel}
              </label>
              <select
                id="fr-type"
                value={freezeType}
                onChange={(e) => setFreezeType(e.target.value as FreezeType)}
                className="input-dark text-xs"
              >
                <option value="vacation">{t.warRoom.freezeVacation}</option>
                <option value="sick_credit">{t.ui.warRoom.sickCreditLabel}</option>
                <option value="sick_vote">{t.warRoom.freezeSickVote}</option>
                <option value="medical_hold">{t.ui.warRoom.medicalHoldLabel}</option>
                {pact.rulesJson.allowCycleRecoveryFlex && cycleRecoveryOptIn && (
                  <option value="flex">{t.warRoom.freezeFlex}</option>
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="fr-week" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.ui.warRoom.freezeWeekLabel}
                </label>
                <input
                  id="fr-week"
                  type="number"
                  min={0}
                  max={Math.max(0, pact.durationWeeks - 1)}
                  value={freezeWeek}
                  onChange={(e) => setFreezeWeek(Math.max(0, Number(e.target.value) || 0))}
                  className="input-dark font-mono-num"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="fr-dur" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.ui.warRoom.freezeDurationLabel}
                </label>
                <input
                  id="fr-dur"
                  type="number"
                  min={1}
                  max={12}
                  value={freezeDuration}
                  onChange={(e) =>
                    setFreezeDuration(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                  }
                  className="input-dark font-mono-num"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="fr-reason" className="text-xs font-semibold text-[#F4F6F8]">
                {t.warRoom.freezeReasonPrivateHint}
              </label>
              <input
                id="fr-reason"
                type="text"
                maxLength={240}
                value={freezeReason}
                onChange={(e) => setFreezeReason(e.target.value)}
                className="input-dark text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={busyAction === "freeze-create"}
              className="btn-volt text-xs py-2.5 w-full"
            >
              {t.warRoom.submitFreezeBtn}
            </button>
          </form>

          <div className="lg:col-span-7 flex flex-col gap-3">
            {freezes.length === 0 ? (
              <div className="surface-panel p-8 text-center text-sm text-[#98A2B3]">
                {t.ui.warRoom.noFreezes}
              </div>
            ) : (
              freezes.map((f) => {
                const owner = memberById.get(f.userId);
                return (
                  <div
                    key={f.id}
                    className="surface-panel p-4 flex flex-col gap-2.5 border-white/10"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#F4F6F8]">
                          {owner?.displayName ?? "Member"}
                        </span>
                        <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[#475569]/35 border border-[#475569] text-[#F4F6F8]">
                          {formatFreezeLabel(f)}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "font-mono-num text-[10px] font-bold uppercase px-2 py-0.5 rounded border",
                          f.status === "approved" && "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]",
                          f.status === "rejected" && "bg-[#FF5A1F]/12 border-[#FF5A1F]/35 text-[#FF5A1F]",
                          f.status === "pending" && "bg-[#181B21] border-white/15 text-[#98A2B3]"
                        )}
                      >
                        {f.status === "approved"
                          ? t.ui.warRoom.freezeApproved
                          : f.status === "rejected"
                            ? t.ui.warRoom.freezeRejected
                            : t.ui.warRoom.freezePending}
                      </span>
                    </div>

                    <div className="font-mono-num text-xs text-[#98A2B3]">
                      W{f.weekIndex + 1} · {f.durationWeeks} {t.common.weeks}
                      {f.isOwn && f.reason ? ` · ${f.reason}` : ""}
                    </div>

                    {f.status === "pending" && !f.isOwn && f.type !== "pause" && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyAction === `fvote-${f.id}`}
                          onClick={() => handleFreezeVote(f.id, "approve")}
                          className="btn-volt text-xs py-1.5 px-3"
                        >
                          {t.ui.warRoom.approveFreeze}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `fvote-${f.id}`}
                          onClick={() => handleFreezeVote(f.id, "reject")}
                          className="btn-danger text-xs py-1.5 px-3"
                        >
                          {t.ui.warRoom.rejectFreeze}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TIME CAPSULE TAB */}
      {tab === "capsule" && (
        <TimeCapsulePanel
          pactId={pact.id}
          viewerUserId={viewerUserId}
          snapshots={mirrorSnapshots}
          mirrorMediaUrls={mirrorMediaUrls}
          publicShamePhotosEnabled={publicShamePhotosEnabled}
          userPublicShamePhotosOptIn={userPublicShamePhotosOptIn}
          onRefresh={refresh}
        />
      )}

      {/* STRENGTH CHART TAB */}
      {tab === "strength" && (
        <StrengthProgressionChart workouts={workouts} members={members} />
      )}

      {/* SETTLEMENTS / PAYOUT TAB */}
      {tab === "settlements" && (
        <div className="flex flex-col gap-5">
          <div className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
                  {t.warRoom.payoutTitle}
                </h2>
                <p className="text-xs text-[#98A2B3] mt-0.5">
                  {isLim ? t.warRoom.realizedPotNote : t.warRoom.ezSettleDisclaimer}
                </p>
              </div>
              {pact.status === "completed" && (
                <button
                  type="button"
                  disabled={busyAction === "settle"}
                  onClick={handleRunSettlement}
                  className="btn-volt text-xs py-2.5 px-4"
                >
                  {busyAction === "settle"
                    ? t.ui.warRoom.settling
                    : t.ui.warRoom.triggerSettlement}
                </button>
              )}
            </div>

            {settlement.allTiedRefund && (
              <div className="surface-elevated p-3.5 border border-[#C8FF00]/35 flex items-center gap-2 text-xs text-[#C8FF00]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t.ui.warRoom.allTiedRefundNotice}</span>
              </div>
            )}

            <div className="overflow-x-auto matrix-scroll">
              <table className="w-full text-xs text-left min-w-[560px]">
                <thead>
                  <tr className="border-b border-white/10 font-mono-num text-[10px] uppercase text-[#98A2B3]">
                    <th className="py-2 pr-3">{t.ui.warRoom.memberColumn}</th>
                    <th className="py-2 px-2 text-right">{t.ui.warRoom.completedColumn}</th>
                    <th className="py-2 px-2 text-right">{t.ui.warRoom.missedColumn}</th>
                    <th className="py-2 px-2 text-right">{t.newPact.penaltyPerMissLabel.replace(" (€)", "")}</th>
                    <th className="py-2 pl-2 text-right">{t.ui.warRoom.payoutsLabel}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {settlement.members.map((ms) => {
                    const m = memberById.get(ms.userId);
                    return (
                      <tr key={ms.userId}>
                        <td className="py-2.5 pr-3 font-semibold text-[#F4F6F8]">
                          {m?.displayName ?? ms.userId.slice(0, 8)}
                          {ms.isWinner && (
                            <span className="ml-2 font-mono-num text-[10px] text-[#C8FF00]">
                              WIN
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-[#F4F6F8]">
                          {ms.totalCompletedWorkouts}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-[#FF5A1F]">
                          {ms.totalMissedWorkouts}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-[#98A2B3]">
                          {formatMoney(
                            isLim ? ms.settledContributionCents : ms.theoreticalPenaltyCents,
                            pact.currency,
                            locale
                          )}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono-num font-bold text-[#C8FF00]">
                          {ms.refundCents > 0
                            ? `${formatMoney(ms.refundCents, pact.currency, locale)} (ref)`
                            : formatMoney(ms.payoutCents, pact.currency, locale)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* EZ-Mode minimal transfers + dual confirm */}
          {!isLim && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="surface-panel p-5 flex flex-col gap-3">
                <h3 className="font-display text-base font-bold text-[#F4F6F8]">
                  {t.ui.warRoom.openTransfersTitle}
                </h3>
                {settlement.openTransfers.length === 0 ? (
                  <p className="text-xs text-[#98A2B3]">{t.ui.warRoom.noTransfers}</p>
                ) : (
                  settlement.openTransfers.map((tr) => {
                    const fromM = memberById.get(tr.fromUserId);
                    const toM = memberById.get(tr.toUserId);
                    const handle = toM?.paypalMeHandle?.replace(/^@/, "").trim();
                    const amountDecimal = (tr.amountCents / 100).toFixed(2);
                    const canMark = tr.fromUserId === viewerUserId;
                    return (
                      <div
                        key={`${tr.fromUserId}-${tr.toUserId}`}
                        className="surface-elevated p-3.5 flex flex-col gap-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#F4F6F8]">
                            <strong>{fromM?.displayName}</strong> →{" "}
                            <strong>{toM?.displayName}</strong>
                          </span>
                          <span className="font-mono-num font-bold text-[#FF5A1F]">
                            {formatMoney(tr.amountCents, pact.currency, locale)}
                          </span>
                        </div>
                        {canMark && (
                          <div className="flex flex-wrap gap-2">
                            {handle && (
                              <a
                                href={`https://paypal.me/${encodeURIComponent(handle)}/${amountDecimal}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-ghost text-xs py-1.5 px-3"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>{t.ui.warRoom.paypalPayBtn}</span>
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={busyAction === `ez-mark-${tr.toUserId}`}
                              onClick={() => handleMarkEzPaid(tr.toUserId, tr.amountCents)}
                              className="btn-volt text-xs py-1.5 px-3"
                            >
                              {t.warRoom.markPaidBtn}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="surface-panel p-5 flex flex-col gap-3">
                <h3 className="font-display text-base font-bold text-[#F4F6F8]">
                  {t.ui.warRoom.recordedSettlementsTitle}
                </h3>
                {ezSettlements.length === 0 ? (
                  <p className="text-xs text-[#98A2B3]">{t.ui.warRoom.noTransfers}</p>
                ) : (
                  ezSettlements.map((s) => {
                    const fromM = memberById.get(s.fromUserId);
                    const toM = memberById.get(s.toUserId);
                    const isRecipient = s.toUserId === viewerUserId;
                    const isParty =
                      s.fromUserId === viewerUserId || s.toUserId === viewerUserId;

                    return (
                      <div key={s.id} className="surface-elevated p-3.5 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#F4F6F8]">
                            {fromM?.displayName} → {toM?.displayName}
                          </span>
                          <span className="font-mono-num font-bold text-[#F4F6F8]">
                            {formatMoney(s.amountCents, s.currency, locale)}
                          </span>
                        </div>
                        <span className="font-mono-num text-[10px] uppercase text-[#98A2B3]">
                          {s.status}
                        </span>
                        {/* Private declineReason ONLY visible to sender/recipient ([H-03]) */}
                        {isParty && s.declineReason && (
                          <div className="text-[11px] text-[#FF5A1F] bg-[#FF5A1F]/10 p-2 rounded">
                            {t.warRoom.declineReasonSelfOnly}: {s.declineReason}
                          </div>
                        )}
                        {isRecipient && s.status === "pending_confirmation" && (
                          <div className="flex flex-col gap-2 pt-1">
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => handleConfirmEz(s.id, "confirm")}
                                className="btn-volt text-xs py-1.5 px-3"
                              >
                                {t.warRoom.confirmReceiptBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setDecliningId(decliningId === s.id ? null : s.id)
                                }
                                className="btn-danger text-xs py-1.5 px-3"
                              >
                                {t.warRoom.declineBtn}
                              </button>
                            </div>
                            {decliningId === s.id && (
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={declineReason}
                                  onChange={(e) => setDeclineReason(e.target.value)}
                                  placeholder={t.ui.warRoom.declineReasonPrompt}
                                  className="input-dark text-xs py-1.5 flex-1"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleConfirmEz(s.id, "decline", declineReason.trim())
                                  }
                                  className="btn-danger text-xs py-1.5 px-3 shrink-0"
                                >
                                  {t.ui.warRoom.submitDecline}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* RULES TAB */}
      {tab === "rules" && (
        <div className="max-w-3xl">
          <PactContractCard
            title={pact.title}
            stakeMode={pact.stakeMode as "ez_mode" | "locked_in_mode"}
            payoutRule={pact.payoutRule as "low_miss_split" | "tie_breaker_workouts" | "group_pot" | "charity"}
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
      )}

      {/* Check-In Modal */}
      <CheckInModal
        open={checkInOpen}
        onClose={() => {
          setCheckInOpen(false);
          setAttachWorkout(null);
        }}
        pactId={pact.id}
        rules={pact.rulesJson}
        attachWorkout={attachWorkout}
        onSuccess={refresh}
      />

      {/* Lightbox */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label={t.ui.warRoom.lightboxClose}
            className="absolute top-4 right-4 p-2 rounded-lg bg-[#111317] border border-white/15 text-[#F4F6F8] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt={t.ui.warRoom.photoPreviewAlt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-full rounded-xl object-contain border border-white/10"
          />
        </div>
      )}
    </div>
  );
}
