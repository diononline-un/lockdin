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

  const statusLabel = (status: ShameStatus) => {
    if (status === "BROKEN") return t.ui.rankings.shameStatusBroken;
    if (status === "SHAKY") return t.ui.rankings.shameStatusShaky;
    return t.ui.rankings.shameStatusLocked;
  };

  const statusStyle = (status: ShameStatus) => {
    if (status === "BROKEN")
      return "bg-[var(--accent-orange-soft)] border-[var(--accent-orange-border)] text-[var(--accent-orange)]";
    if (status === "SHAKY")
      return "bg-[var(--bg-elevated)] border-[var(--accent-orange-border)] text-[var(--text-primary)]";
    return "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]";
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
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] font-mono-num text-[10px] font-bold text-[var(--accent-orange)]">
            <Skull className="w-3.5 h-3.5" />
            <span>{t.wallOfShame.title}</span>
          </span>
          <span className="font-mono-num text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            {publicPhotosEnabled
              ? t.ui.rankings.photosEnabledBadge
              : t.ui.rankings.statsOnlyBadge}
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[var(--text-primary)]">
          {t.wallOfShame.title}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t.wallOfShame.subtitle}</p>
      </div>

      <div className="surface-elevated p-4 flex flex-col gap-2 text-xs text-[var(--text-secondary)]">
        {!publicPhotosEnabled && (
          <p className="text-[var(--text-primary)] font-medium flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0" />
            <span>{t.wallOfShame.statsOnlyNotice}</span>
          </p>
        )}
        <p>{t.wallOfShame.optInNotice} {t.wallOfShame.autoHideNotice}</p>
      </div>

      {reportMsg && (
        <div
          role="status"
          className="surface-panel p-3.5 border-[var(--accent-volt-border)] text-xs text-[var(--accent-volt-text)] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{reportMsg}</span>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="surface-panel p-10 text-center flex flex-col items-center gap-3">
          <Shield className="w-8 h-8 text-[var(--accent-volt-text)]" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.wallOfShame.emptyTitle}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] max-w-md">{t.wallOfShame.emptyBody}</p>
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
                className="surface-panel p-5 flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono-num text-xs font-bold text-[var(--text-primary)] flex items-center justify-center shrink-0">
                      {entry.avatarInitials}
                    </span>
                    <div className="min-w-0">
                      <div className="font-display text-base font-bold text-[var(--text-primary)] truncate">
                        {entry.displayName}
                      </div>
                      <span className="font-mono-num text-[10px] text-[var(--text-secondary)]">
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
                    {statusLabel(entry.status)}
                  </span>
                </div>

                {showPhoto && entry.publicPhotoUrl && (
                  <img
                    src={entry.publicPhotoUrl}
                    alt={entry.displayName}
                    className="w-full h-56 object-cover rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                  />
                )}

                {isHidden && (
                  <div className="rounded-lg bg-[var(--accent-orange-soft)] border border-[var(--accent-orange-border)] p-3 text-xs text-[var(--accent-orange)] font-mono-num">
                    {t.wallOfShame.reportedBadge}
                  </div>
                )}

                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[var(--text-secondary)] uppercase">
                      {t.leaderboard.completionCol}
                    </dt>
                    <dd className="font-mono-num font-bold text-[var(--text-primary)] mt-0.5">
                      {entry.completionPct}%
                    </dd>
                  </div>
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[var(--text-secondary)] uppercase">
                      {t.wallOfShame.missesLabel}
                    </dt>
                    <dd className="font-mono-num font-bold text-[var(--accent-orange)] mt-0.5">
                      {entry.unrecoveredPenalties}
                    </dd>
                  </div>
                  <div className="surface-elevated p-2.5">
                    <dt className="text-[10px] font-mono-num text-[var(--text-secondary)] uppercase">
                      {t.ui.rankings.makeUpBankShort}
                    </dt>
                    <dd className="font-mono-num font-bold text-[var(--text-secondary)] mt-0.5">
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
                    <Flag className="w-3.5 h-3.5 text-[var(--accent-orange)]" />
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
          className="fixed inset-0 z-50 bg-[var(--overlay-backdrop)] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSubmitReport}
            className="surface-panel w-full max-w-md p-6 flex flex-col gap-4 border-[var(--border-strong)]"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                {t.ui.rankings.reportTitle}
              </h2>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                aria-label={t.common.close}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">{reportTarget.displayName}</strong> ·{" "}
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
              <div className="text-xs text-[var(--accent-orange)] flex items-center gap-1.5">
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
