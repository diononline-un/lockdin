"use client";

import React, { useState } from "react";
import { AlertCircle, CheckCircle2, Flag, Shield, Skull, X } from "lucide-react";
import type { ShameStatus, WallOfShameEntry } from "@/lib/public-rankings";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";

function extractSnapshotId(url: string | null): string | null {
  if (!url) return null;
  const parts = url.split("/");
  return parts[parts.length - 1] || null;
}

export function WallOfShameClient({
  entries,
  publicPhotosEnabled,
}: {
  entries: WallOfShameEntry[];
  publicPhotosEnabled: boolean;
}) {
  const { t } = useI18n();
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [reportTarget, setReportTarget] = useState<{
    userId: string;
    displayName: string;
    snapshotId: string | null;
  } | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reportMsg, setReportMsg] = useState<string | null>(null);
  const [reportErr, setReportErr] = useState<string | null>(null);

  const statusStyle = (status: ShameStatus) => {
    if (status === "BROKEN")
      return "bg-[#FF5A1F]/15 border-[#FF5A1F]/50 text-[#FF5A1F]";
    if (status === "SHAKY")
      return "bg-[#181B21] border-[#FF5A1F]/35 text-[#F4F6F8]";
    return "bg-[#C8FF00]/12 border-[#C8FF00]/35 text-[#C8FF00]";
  };

  const handleSubmitReport = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!reportTarget) return;
    setReportErr(null);
    setReportMsg(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/public/shame-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snapshotId: reportTarget.snapshotId,
          reason: reportReason.trim() || "User report via Wall of Shame",
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setReportErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }

      setHiddenIds((prev) => {
        const next = new Set(prev);
        next.add(reportTarget.userId);
        return next;
      });
      setReportMsg(t.ui.rankings.reportSuccess);
      setReportTarget(null);
      setReportReason("");
    } catch {
      setReportErr(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#111317] border border-white/10 font-mono-num text-[10px] font-bold text-[#FF5A1F]">
            <Skull className="w-3.5 h-3.5" />
            <span>{t.wallOfShame.title}</span>
          </span>
          <span className="font-mono-num text-[10px] font-bold px-2.5 py-1 rounded bg-[#181B21] border border-white/10 text-[#98A2B3]">
            {publicPhotosEnabled
              ? t.ui.rankings.photosEnabledBadge
              : t.ui.rankings.statsOnlyBadge}
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F4F6F8]">
          {t.wallOfShame.title}
        </h1>
        <p className="text-sm text-[#98A2B3]">{t.wallOfShame.subtitle}</p>
      </div>

      <div className="surface-elevated p-4 flex flex-col gap-2 text-xs text-[#98A2B3]">
        {!publicPhotosEnabled && (
          <p className="text-[#F4F6F8] font-medium flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#C8FF00] shrink-0" />
            <span>{t.wallOfShame.statsOnlyNotice}</span>
          </p>
        )}
        <p>{t.wallOfShame.optInNotice} {t.wallOfShame.autoHideNotice}</p>
      </div>

      {reportMsg && (
        <div
          role="status"
          className="surface-panel p-3.5 border-[#C8FF00]/40 text-xs text-[#C8FF00] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{reportMsg}</span>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="surface-panel p-10 text-center flex flex-col items-center gap-3">
          <Shield className="w-8 h-8 text-[#C8FF00]" />
          <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
            {t.wallOfShame.emptyTitle}
          </h2>
          <p className="text-sm text-[#98A2B3] max-w-md">{t.wallOfShame.emptyBody}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {entries.map((entry) => {
            const isHidden = hiddenIds.has(entry.userId);
            const snapshotId = extractSnapshotId(entry.publicPhotoUrl);
            const showPhoto =
              publicPhotosEnabled && Boolean(entry.publicPhotoUrl) && !isHidden;

            return (
              <div
                key={entry.userId}
                className="surface-panel p-5 flex flex-col gap-4 border-white/10"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-lg bg-[#181B21] border border-white/10 font-mono-num text-xs font-bold text-[#F4F6F8] flex items-center justify-center shrink-0">
                      {entry.avatarInitials}
                    </span>
                    <div className="min-w-0">
                      <div className="font-display text-base font-bold text-[#F4F6F8] truncate">
                        {entry.displayName}
                      </div>
                      <span className="font-mono-num text-[10px] text-[#98A2B3]">
                        {entry.finalizedWeeks}W {t.ui.rankings.finalizedCol}
                      </span>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border shrink-0",
                      statusStyle(entry.status)
                    )}
                  >
                    {entry.status}
                  </span>
                </div>

                {showPhoto && entry.publicPhotoUrl && (
                  <img
                    src={entry.publicPhotoUrl}
                    alt={entry.displayName}
                    className="w-full h-56 object-cover rounded-lg border border-white/10 bg-[#090A0C]"
                  />
                )}

                {isHidden && (
                  <div className="rounded-lg bg-[#FF5A1F]/10 border border-[#FF5A1F]/35 p-3 text-xs text-[#FF5A1F] font-mono-num">
                    {t.wallOfShame.reportedBadge}
                  </div>
                )}

                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[#98A2B3] uppercase">
                      {t.leaderboard.completionCol}
                    </dt>
                    <dd className="font-mono-num font-bold text-[#F4F6F8] mt-0.5">
                      {entry.completionPct}%
                    </dd>
                  </div>
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[#98A2B3] uppercase">
                      {t.wallOfShame.missesLabel}
                    </dt>
                    <dd className="font-mono-num font-bold text-[#FF5A1F] mt-0.5">
                      {entry.unrecoveredPenalties}
                    </dd>
                  </div>
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[#98A2B3] uppercase">
                      Bank
                    </dt>
                    <dd className="font-mono-num font-bold text-[#98A2B3] mt-0.5">
                      {(entry.openMakeUpUnits / 2).toFixed(1)}
                    </dd>
                  </div>
                </dl>

                {snapshotId && (
                  <button
                    type="button"
                    disabled={isHidden}
                    onClick={() => {
                      setReportErr(null);
                      setReportTarget({
                        userId: entry.userId,
                        displayName: entry.displayName,
                        snapshotId,
                      });
                    }}
                    className="btn-ghost text-xs py-2 self-start mt-auto"
                  >
                    <Flag className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    <span>{isHidden ? t.wallOfShame.reportedBadge : t.wallOfShame.reportBtn}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Report / Auto-Hide Modal */}
      {reportTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSubmitReport}
            className="surface-panel w-full max-w-md p-6 flex flex-col gap-4 border-white/15"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
                {t.ui.rankings.reportTitle}
              </h2>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="text-[#98A2B3] hover:text-[#F4F6F8] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#98A2B3]">
              <strong className="text-[#F4F6F8]">{reportTarget.displayName}</strong> ·{" "}
              {t.wallOfShame.autoHideNotice}
            </p>
            <textarea
              rows={3}
              required
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder={t.ui.rankings.reportReasonPlaceholder}
              className="input-dark text-xs resize-y"
            />
            {reportErr && (
              <div className="text-xs text-[#FF5A1F] flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{reportErr}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="btn-ghost text-xs py-2 px-4"
              >
                {t.common.cancel}
              </button>
              <button type="submit" disabled={submitting} className="btn-danger text-xs py-2 px-4">
                <Flag className="w-3.5 h-3.5" />
                <span>{submitting ? t.common.saving : t.ui.rankings.reportSubmitBtn}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
