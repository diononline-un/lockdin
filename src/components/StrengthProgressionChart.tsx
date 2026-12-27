"use client";

import React, { useMemo, useState } from "react";
import { Dumbbell } from "lucide-react";
import type { PactWarRoomView } from "@/lib/pact-loader";
import { useI18n } from "@/lib/i18n";
import { formatShortDate } from "@/lib/format";

interface StrengthPoint {
  id: string;
  date: string;
  title: string;
  volumeKg: number;
  topLiftKg: number;
  topLiftName?: string;
}

export function StrengthProgressionChart({
  workouts,
  members,
}: {
  workouts: PactWarRoomView["workouts"];
  members: PactWarRoomView["members"];
}) {
  const { locale, t } = useI18n();
  const [selectedUserId, setSelectedUserId] = useState<string>("all");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points: StrengthPoint[] = useMemo(() => {
    return workouts
      .filter(
        (w) =>
          w.status !== "voided" &&
          (selectedUserId === "all" || w.userId === selectedUserId) &&
          typeof w.metricsJson?.totalVolumeKg === "number" &&
          w.metricsJson.totalVolumeKg > 0
      )
      .slice()
      .sort((a, b) => a.performedAt.localeCompare(b.performedAt))
      .map((w) => ({
        id: w.id,
        date: w.localDate,
        title: w.title,
        volumeKg: Math.round(w.metricsJson?.totalVolumeKg ?? 0),
        topLiftKg: Math.round(w.metricsJson?.topLiftKg ?? 0),
        topLiftName: w.metricsJson?.topLiftName,
      }));
  }, [workouts, selectedUserId]);

  const totalVolumeKg = useMemo(
    () => points.reduce((sum, p) => sum + p.volumeKg, 0),
    [points]
  );
  const peakLift = useMemo(() => {
    let best: StrengthPoint | null = null;
    for (const p of points) {
      if (p.topLiftKg > (best?.topLiftKg ?? 0)) best = p;
    }
    return best;
  }, [points]);

  const W = 720;
  const H = 240;
  const PAD_L = 56;
  const PAD_R = 20;
  const PAD_T = 20;
  const PAD_B = 34;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const maxVol = Math.max(1000, ...points.map((p) => p.volumeKg));
  const coords = points.map((p, i) => {
    const x = points.length === 1 ? PAD_L + plotW / 2 : PAD_L + (i / (points.length - 1)) * plotW;
    const y = PAD_T + plotH - (p.volumeKg / maxVol) * plotH;
    return { x, y, p, i };
  });

  const polylineStr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const activePoint = hoveredIdx !== null ? coords[hoveredIdx] : coords[coords.length - 1] ?? null;

  return (
    <div className="surface-panel p-5 sm:p-6 flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Dumbbell className="w-5 h-5 text-[var(--accent-volt-text)]" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.ui.warRoom.tonnageLabel}
          </h2>
        </div>

        <select
          value={selectedUserId}
          onChange={(e) => {
            setSelectedUserId(e.target.value);
            setHoveredIdx(null);
          }}
          className="input-dark sm:w-48 text-xs py-1.5"
        >
          <option value="all">{t.ui.landing.demoFilterAll}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.displayName}
            </option>
          ))}
        </select>
      </div>

      {points.length === 0 ? (
        <div className="surface-elevated p-8 text-center text-xs sm:text-sm text-[var(--text-secondary)]">
          {t.ui.warRoom.noStrengthData}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <div className="surface-elevated p-3">
              <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                {t.ui.warRoom.totalLiftedLabel}
              </span>
              <span className="font-mono-num text-lg font-bold text-[var(--accent-volt-text)]">
                {totalVolumeKg.toLocaleString(locale === "de" ? "de-DE" : "en-GB")} kg
              </span>
            </div>
            <div className="surface-elevated p-3">
              <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                {t.ui.warRoom.sessionsLabel}
              </span>
              <span className="font-mono-num text-lg font-bold text-[var(--text-primary)]">
                {points.length}
              </span>
            </div>
            <div className="surface-elevated p-3">
              <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                {t.ui.warRoom.topLiftLabel}
              </span>
              <span className="font-mono-num text-lg font-bold text-[var(--text-primary)]">
                {peakLift && peakLift.topLiftKg > 0 ? `${peakLift.topLiftKg} kg` : "—"}
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto matrix-scroll">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="w-full min-w-[460px] h-auto"
              role="img"
              aria-label={t.ui.warRoom.tonnageLabel}
            >
              {/* Horizontal gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = PAD_T + plotH * (1 - ratio);
                const val = Math.round(maxVol * ratio);
                return (
                  <g key={ratio}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={W - PAD_R}
                      y2={y}
                      stroke="var(--border-subtle)"
                      strokeWidth="1"
                    />
                    <text
                      x={PAD_L - 8}
                      y={y + 3}
                      fill="var(--text-secondary)"
                      fontSize="10"
                      textAnchor="end"
                      fontFamily="monospace"
                    >
                      {val >= 1000 ? `${(val / 1000).toFixed(1)}t` : `${val}`}
                    </text>
                  </g>
                );
              })}

              {/* Bars */}
              {coords.map((c) => {
                const barW = Math.max(6, Math.min(24, plotW / Math.max(3, points.length) * 0.45));
                const barH = Math.max(2, PAD_T + plotH - c.y);
                return (
                  <rect
                    key={`bar-${c.p.id}`}
                    x={c.x - barW / 2}
                    y={c.y}
                    width={barW}
                    height={barH}
                    rx="2"
                    fill="var(--accent-volt-text)"
                    fillOpacity={hoveredIdx === c.i ? 0.35 : 0.16}
                  />
                );
              })}

              {/* Polyline */}
              {coords.length > 1 && (
                <polyline
                  fill="none"
                  stroke="var(--accent-volt-text)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={polylineStr}
                />
              )}

              {/* Data nodes */}
              {coords.map((c) => (
                <g key={c.p.id}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={hoveredIdx === c.i ? 5.5 : 3.5}
                    fill={hoveredIdx === c.i ? "var(--text-primary)" : "var(--accent-volt-text)"}
                    stroke="var(--bg-canvas)"
                    strokeWidth="2"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(c.i)}
                    onClick={() => setHoveredIdx(c.i)}
                  />
                  {(coords.length <= 8 || c.i === 0 || c.i === coords.length - 1) && (
                    <text
                      x={c.x}
                      y={H - 10}
                      fill="var(--text-secondary)"
                      fontSize="9"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      {c.p.date.slice(5)}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </div>

          {activePoint && (
            <div className="surface-elevated px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {formatShortDate(activePoint.p.date, locale)}
                </span>
                <span className="font-semibold text-[var(--text-primary)]">{activePoint.p.title}</span>
              </div>
              <div className="flex items-center gap-3 font-mono-num">
                <span className="font-bold text-[var(--accent-volt-text)]">
                  {activePoint.p.volumeKg.toLocaleString(locale === "de" ? "de-DE" : "en-GB")} kg
                </span>
                {activePoint.p.topLiftKg > 0 && (
                  <span className="text-[var(--text-secondary)]">
                    {activePoint.p.topLiftName ?? t.ui.warRoom.topLiftLabel}: {activePoint.p.topLiftKg} kg
                  </span>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
