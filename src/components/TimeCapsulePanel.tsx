"use client";

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Columns2,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import type { CheckpointType } from "@/db/schema";
import type { PactWarRoomView } from "@/lib/pact-loader";
import { useI18n } from "@/lib/i18n";
import { cn, getMonthLabel } from "@/lib/format";

export interface TimeCapsulePanelProps {
  pactId: string;
  viewerUserId: string;
  snapshots: PactWarRoomView["mirrorSnapshots"];
  mirrorMediaUrls: Record<string, string>;
  publicShamePhotosEnabled: boolean;
  userPublicShamePhotosOptIn: boolean;
  onRefresh: () => void;
}

export function TimeCapsulePanel({
  pactId,
  viewerUserId,
  snapshots,
  mirrorMediaUrls,
  publicShamePhotosEnabled,
  userPublicShamePhotosOptIn,
  onRefresh,
}: TimeCapsulePanelProps) {
  const { locale, t } = useI18n();
  const ownSnapshots = useMemo(
    () =>
      snapshots
        .filter((s) => s.userId === viewerUserId)
        .slice()
        .sort((a, b) => a.monthNumber - b.monthNumber),
    [snapshots, viewerUserId]
  );

  const [compareMode, setCompareMode] = useState<"side" | "curtain">("side");
  const [curtainPct, setCurtainPct] = useState<number>(50);
  const [leftId, setLeftId] = useState<string>(ownSnapshots[0]?.id ?? "");
  const [rightId, setRightId] = useState<string>(
    ownSnapshots[ownSnapshots.length - 1]?.id ?? ""
  );

  const [checkpointType, setCheckpointType] = useState<CheckpointType>("monthly");
  const [monthNumber, setMonthNumber] = useState<number>(1);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeLeft =
    ownSnapshots.find((s) => s.id === leftId) ?? ownSnapshots[0] ?? null;
  const activeRight =
    ownSnapshots.find((s) => s.id === rightId) ??
    ownSnapshots[ownSnapshots.length - 1] ??
    null;

  const canToggleShame = publicShamePhotosEnabled && userPublicShamePhotosOptIn;

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError(t.warRoom.photoLabel);
      return;
    }

    const effectiveMonth =
      checkpointType === "day_1" ? 0 : checkpointType === "day_end" ? 99 : monthNumber;

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("photo", file);
      fd.append("checkpointType", checkpointType);
      fd.append("monthNumber", String(effectiveMonth));

      const res = await fetch(`/api/pacts/${pactId}/capsule`, {
        method: "POST",
        body: fd,
      });
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      setFile(null);
      onRefresh();
    } catch {
      setError(t.common.networkError);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (snapshotId: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/capsule/${snapshotId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      onRefresh();
    } catch {
      setError(t.common.networkError);
    }
  };

  const handleToggleShame = async (snapshotId: string, nextVal: boolean) => {
    setError(null);
    try {
      const res = await fetch(`/api/capsule/${snapshotId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublicShame: nextVal }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      onRefresh();
    } catch {
      setError(t.common.networkError);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-lg font-bold text-[#F4F6F8]">
            {t.warRoom.capsuleTitle}
          </h2>
          <p className="text-xs text-[#98A2B3] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-[#C8FF00] shrink-0" />
            <span>{t.warRoom.capsuleConsentHint}</span>
          </p>
        </div>

        {/* Upload form */}
        <form
          onSubmit={handleUpload}
          className="surface-elevated p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="tc-type" className="text-[11px] font-semibold text-[#98A2B3]">
              {t.ui.warRoom.checkpointTypeLabel}
            </label>
            <select
              id="tc-type"
              value={checkpointType}
              onChange={(e) => setCheckpointType(e.target.value as CheckpointType)}
              className="input-dark text-xs py-2"
            >
              <option value="day_1">{t.ui.warRoom.checkpointDay1}</option>
              <option value="monthly">{t.ui.warRoom.checkpointMonthly}</option>
              <option value="day_end">{t.ui.warRoom.checkpointEnd}</option>
            </select>
          </div>

          {checkpointType === "monthly" && (
            <div className="flex flex-col gap-1">
              <label htmlFor="tc-month" className="text-[11px] font-semibold text-[#98A2B3]">
                {t.ui.warRoom.monthLabel}
              </label>
              <input
                id="tc-month"
                type="number"
                min={1}
                max={12}
                value={monthNumber}
                onChange={(e) => setMonthNumber(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
                className="input-dark font-mono-num text-xs py-2"
              />
            </div>
          )}

          <div
            className={cn(
              "flex flex-col gap-1",
              checkpointType === "monthly" ? "sm:col-span-1" : "sm:col-span-2"
            )}
          >
            <label htmlFor="tc-file" className="text-[11px] font-semibold text-[#98A2B3]">
              {t.warRoom.photoLabel}
            </label>
            <input
              id="tc-file"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="input-dark text-xs py-1.5"
            />
          </div>

          <button type="submit" disabled={uploading} className="btn-volt text-xs py-2.5 w-full">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? t.ui.warRoom.uploading : t.ui.warRoom.uploadCheckpoint}</span>
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs text-[#FF5A1F] flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Comparison View */}
        {ownSnapshots.length === 0 ? (
          <div className="surface-elevated p-8 text-center text-xs sm:text-sm text-[#98A2B3]">
            {t.ui.warRoom.noCapsulePhotos}
          </div>
        ) : (
          <div className="flex flex-col gap-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-[10px] bg-[#090A0C] border border-white/10 p-0.5">
                <button
                  type="button"
                  onClick={() => setCompareMode("side")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold cursor-pointer",
                    compareMode === "side"
                      ? "bg-[#181B21] text-[#C8FF00]"
                      : "text-[#98A2B3]"
                  )}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>{t.ui.warRoom.compareSideBySide}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode("curtain")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold cursor-pointer",
                    compareMode === "curtain"
                      ? "bg-[#181B21] text-[#C8FF00]"
                      : "text-[#98A2B3]"
                  )}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{t.ui.warRoom.compareCurtain}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="text-[#98A2B3]">
                  {t.ui.warRoom.selectLeft}:
                  <select
                    value={activeLeft?.id ?? ""}
                    onChange={(e) => setLeftId(e.target.value)}
                    className="input-dark inline-block w-auto ml-1.5 py-1 text-xs"
                  >
                    {ownSnapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {getMonthLabel(s.monthNumber, locale)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[#98A2B3]">
                  {t.ui.warRoom.selectRight}:
                  <select
                    value={activeRight?.id ?? ""}
                    onChange={(e) => setRightId(e.target.value)}
                    className="input-dark inline-block w-auto ml-1.5 py-1 text-xs"
                  >
                    {ownSnapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {getMonthLabel(s.monthNumber, locale)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {activeLeft && activeRight && compareMode === "side" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[activeLeft, activeRight].map((snap, idx) => (
                  <div
                    key={`${snap.id}-${idx}`}
                    className="surface-elevated overflow-hidden flex flex-col"
                  >
                    <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between text-xs font-mono-num">
                      <span className="text-[#C8FF00] font-bold">
                        {getMonthLabel(snap.monthNumber, locale)}
                      </span>
                      <span className="text-[#98A2B3]">{snap.createdAt.slice(0, 10)}</span>
                    </div>
                    <img
                      src={mirrorMediaUrls[snap.id] ?? ""}
                      alt={getMonthLabel(snap.monthNumber, locale)}
                      className="w-full h-72 object-cover bg-[#090A0C]"
                    />
                  </div>
                ))}
              </div>
            )}

            {activeLeft && activeRight && compareMode === "curtain" && (
              <div className="flex flex-col gap-2">
                <div className="relative w-full max-w-xl mx-auto h-80 sm:h-96 rounded-[12px] overflow-hidden border border-white/10 bg-[#090A0C] select-none">
                  {/* Right (After) base image */}
                  <img
                    src={mirrorMediaUrls[activeRight.id] ?? ""}
                    alt={getMonthLabel(activeRight.monthNumber, locale)}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {/* Left (Before) clipped overlay */}
                  <img
                    src={mirrorMediaUrls[activeLeft.id] ?? ""}
                    alt={getMonthLabel(activeLeft.monthNumber, locale)}
                    className="absolute inset-0 w-full h-full object-cover"
                    style={{ clipPath: `inset(0 ${100 - curtainPct}% 0 0)` }}
                  />
                  {/* Curtain divider line */}
                  <div
                    className="absolute inset-y-0 w-0.5 bg-[#C8FF00] pointer-events-none"
                    style={{ left: `${curtainPct}%` }}
                  />
                  <div className="absolute top-3 left-3 px-2 py-0.5 rounded bg-[#090A0C]/85 font-mono-num text-[10px] font-bold text-[#F4F6F8]">
                    {getMonthLabel(activeLeft.monthNumber, locale)}
                  </div>
                  <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-[#090A0C]/85 font-mono-num text-[10px] font-bold text-[#C8FF00]">
                    {getMonthLabel(activeRight.monthNumber, locale)}
                  </div>
                </div>
                <div className="max-w-xl mx-auto w-full flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={curtainPct}
                    onChange={(e) => setCurtainPct(Number(e.target.value))}
                    aria-label={t.ui.warRoom.compareCurtain}
                    className="w-full accent-[#C8FF00]"
                  />
                  <span className="font-mono-num text-xs text-[#98A2B3] w-10 text-right">
                    {curtainPct}%
                  </span>
                </div>
              </div>
            )}

            {/* Snapshot list & controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
              {ownSnapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="surface-elevated p-3 flex flex-col gap-2.5 border border-white/[0.08]"
                >
                  <div className="flex items-center justify-between text-xs font-mono-num">
                    <span className="font-bold text-[#F4F6F8]">
                      {getMonthLabel(snap.monthNumber, locale)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDelete(snap.id)}
                      className="text-[#98A2B3] hover:text-[#FF5A1F] cursor-pointer"
                      aria-label={t.ui.warRoom.deletePhoto}
                      title={t.ui.warRoom.deletePhoto}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {canToggleShame && (
                    <label className="flex items-start gap-2 text-[11px] text-[#98A2B3] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={snap.isPublicShame}
                        onChange={(e) => handleToggleShame(snap.id, e.target.checked)}
                        className="mt-0.5 accent-[#FF5A1F]"
                      />
                      <span>{t.ui.warRoom.shameToggleLabel}</span>
                    </label>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
