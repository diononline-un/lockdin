"use client";

import React, { useMemo, useState } from "react";
import { Info } from "lucide-react";
import type { PactWarRoomView } from "@/lib/pact-loader";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney } from "@/lib/format";

type CellStatus = "hit" | "partial" | "miss" | "pause" | "future" | "active_week";

interface MatrixCell {
  userId: string;
  displayName: string;
  weekIndex: number;
  status: CellStatus;
  completedWorkouts: number;
  completedUnits: number;
  targetWorkouts: number;
  penaltyCents: number;
}

export function WeekMatrix({
  pact,
  members,
  evaluations,
  workouts,
  freezes,
}: {
  pact: PactWarRoomView["pact"];
  members: PactWarRoomView["members"];
  evaluations: PactWarRoomView["evaluations"];
  workouts: PactWarRoomView["workouts"];
  freezes: PactWarRoomView["freezes"];
}) {
  const { locale, t } = useI18n();
  const [selected, setSelected] = useState<MatrixCell | null>(null);

  const weekCount = Math.max(1, Math.min(104, pact.durationWeeks));
  const weekIndices = useMemo(
    () => Array.from({ length: weekCount }, (_, i) => i),
    [weekCount]
  );

  const evalMap = useMemo(() => {
    const map = new Map<string, PactWarRoomView["evaluations"][number]>();
    for (const ev of evaluations) {
      map.set(`${ev.userId}:${ev.weekIndex}`, ev);
    }
    return map;
  }, [evaluations]);

  // Approved freeze/flex/sick_credit coverage map — ALWAYS rendered neutrally as PAUSE / FLEX ([H-03]).
  const pauseSet = useMemo(() => {
    const set = new Set<string>();
    for (const f of freezes) {
      if (f.status !== "approved") continue;
      for (let w = f.weekIndex; w < f.weekIndex + f.durationWeeks; w++) {
        set.add(`${f.userId}:${w}`);
      }
    }
    return set;
  }, [freezes]);

  const workoutUnitsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of workouts) {
      if (w.status === "voided") continue;
      const key = `${w.userId}:${w.weekIndex}`;
      map.set(key, (map.get(key) ?? 0) + w.creditUnits);
    }
    return map;
  }, [workouts]);

  const buildCell = (
    member: PactWarRoomView["members"][number],
    weekIndex: number
  ): MatrixCell => {
    const key = `${member.userId}:${weekIndex}`;
    const ev = evalMap.get(key);
    const liveUnits = workoutUnitsMap.get(key) ?? 0;

    // Neutral Art. 9 mask: never distinguish flex vs sick_credit for peers ([H-03]).
    if (ev?.pauseApplied || pauseSet.has(key)) {
      return {
        userId: member.userId,
        displayName: member.displayName,
        weekIndex,
        status: "pause",
        completedWorkouts: ev ? ev.completedWorkouts : Math.floor(liveUnits / 2),
        completedUnits: ev ? ev.completedUnits : liveUnits,
        targetWorkouts: ev ? ev.targetWorkouts : member.targetWorkoutsPerWeek,
        penaltyCents: ev ? ev.penaltyCents : 0,
      };
    }

    if (ev) {
      let status: CellStatus = "hit";
      if (ev.missedUnits > 0 && ev.completedUnits > 0) status = "partial";
      else if (ev.missedUnits > 0) status = "miss";
      return {
        userId: member.userId,
        displayName: member.displayName,
        weekIndex,
        status,
        completedWorkouts: ev.completedWorkouts,
        completedUnits: ev.completedUnits,
        targetWorkouts: ev.targetWorkouts,
        penaltyCents: ev.penaltyCents,
      };
    }

    const targetUnits = member.targetWorkoutsPerWeek * 2;
    if (weekIndex === pact.currentWeekIndex && pact.status === "active") {
      return {
        userId: member.userId,
        displayName: member.displayName,
        weekIndex,
        status: liveUnits >= targetUnits ? "hit" : liveUnits > 0 ? "partial" : "active_week",
        completedWorkouts: Math.floor(liveUnits / 2),
        completedUnits: liveUnits,
        targetWorkouts: member.targetWorkoutsPerWeek,
        penaltyCents: 0,
      };
    }

    if (weekIndex < pact.currentWeekIndex && liveUnits > 0) {
      return {
        userId: member.userId,
        displayName: member.displayName,
        weekIndex,
        status: liveUnits >= targetUnits ? "hit" : "partial",
        completedWorkouts: Math.floor(liveUnits / 2),
        completedUnits: liveUnits,
        targetWorkouts: member.targetWorkoutsPerWeek,
        penaltyCents: 0,
      };
    }

    return {
      userId: member.userId,
      displayName: member.displayName,
      weekIndex,
      status: "future",
      completedWorkouts: 0,
      completedUnits: 0,
      targetWorkouts: member.targetWorkoutsPerWeek,
      penaltyCents: 0,
    };
  };

  const statusText = (s: CellStatus) => {
    if (s === "hit") return t.warRoom.legendHit;
    if (s === "partial") return t.warRoom.legendPartial;
    if (s === "miss") return t.warRoom.legendMiss;
    if (s === "pause") return t.warRoom.neutralPauseLabel;
    if (s === "active_week") return t.dashboard.statusActive;
    return t.warRoom.legendFuture;
  };

  return (
    <div className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.warRoom.matrixTitle}
          </h2>
          <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5 mt-0.5">
            <Info className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]" />
            <span>{t.warRoom.neutralPauseHint}</span>
          </p>
        </div>
        <span className="font-mono-num text-xs font-bold text-[var(--accent-volt-text)] shrink-0">
          {t.ui.landing.weekPrefix}
          {String(pact.currentWeekIndex + 1).padStart(2, "0")} / {weekCount}
        </span>
      </div>

      <div className="matrix-scroll overflow-x-auto pb-2">
        <div
          className="flex flex-col gap-2.5"
          style={{ minWidth: `${Math.max(640, weekCount * 16 + 168)}px` }}
        >
          {/* Week index header */}
          <div className="flex items-center gap-2 pl-[156px]">
            {weekIndices.map((wIdx) => (
              <div
                key={wIdx}
                className={cn(
                  "flex-1 min-w-[12px] text-center font-mono-num text-[9px]",
                  wIdx === pact.currentWeekIndex
                    ? "text-[var(--accent-volt-text)] font-bold"
                    : "text-[var(--text-muted)]"
                )}
              >
                {weekCount <= 16 || wIdx === 0 || (wIdx + 1) % 4 === 0 || wIdx === pact.currentWeekIndex
                  ? `${wIdx + 1}`
                  : ""}
              </div>
            ))}
          </div>

          {members
            .filter((m) => m.status !== "withdrawn")
            .map((member) => {
              const plates = Math.max(1, Math.min(4, member.targetWorkoutsPerWeek));
              return (
                <div key={member.userId} className="flex items-center gap-2">
                  <div className="w-[148px] shrink-0 flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono-num text-[10px] font-bold text-[var(--text-primary)] flex items-center justify-center shrink-0">
                      {member.avatarInitials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {member.displayName}
                      </div>
                      <div className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                        {member.targetWorkoutsPerWeek}x/{t.common.week}
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 flex items-center gap-[3px]">
                    {weekIndices.map((wIdx) => {
                      const cell = buildCell(member, wIdx);
                      const isCurrent = wIdx === pact.currentWeekIndex;
                      const isSel =
                        selected?.userId === member.userId && selected?.weekIndex === wIdx;
                      const filledPlates = Math.min(plates, Math.floor(cell.completedUnits / 2));

                      return (
                        <button
                          key={wIdx}
                          type="button"
                          onClick={() => setSelected(cell)}
                          onMouseEnter={() => setSelected(cell)}
                          aria-label={`${member.displayName} W${wIdx + 1}: ${statusText(cell.status)}`}
                          className={cn(
                            "flex-1 min-w-[12px] flex flex-col gap-[2px] p-[2px] rounded-[4px] border transition-colors cursor-pointer",
                            isSel
                              ? "border-[var(--text-primary)] bg-[var(--bg-elevated)]"
                              : isCurrent
                                ? "border-[var(--accent-volt-border)] bg-[var(--bg-elevated)]"
                                : "border-transparent hover:border-[var(--border-strong)]"
                          )}
                        >
                          {Array.from({ length: plates }, (_, pIdx) => {
                            // Draw plates bottom-up
                            const plateNum = plates - pIdx;
                            let cls = "bg-[var(--plate-empty)]";
                            if (cell.status === "pause") {
                              cls = "bg-[var(--plate-pause)]";
                            } else if (cell.status === "hit") {
                              cls = "bg-[var(--accent-volt)] ring-1 ring-inset ring-[var(--accent-volt-border)]";
                            } else if (cell.status === "miss") {
                              cls =
                                plateNum <= filledPlates
                                  ? "bg-[var(--accent-volt)] opacity-65 ring-1 ring-inset ring-[var(--accent-volt-border)]"
                                  : "bg-[var(--accent-orange)]";
                            } else if (cell.status === "partial") {
                              cls =
                                plateNum <= filledPlates
                                  ? "bg-[var(--accent-volt)] ring-1 ring-inset ring-[var(--accent-volt-border)]"
                                  : cell.completedUnits % 2 === 1 && plateNum === filledPlates + 1
                                    ? "bg-[var(--accent-volt)] opacity-50 ring-1 ring-inset ring-[var(--accent-volt-border)]"
                                    : "bg-[var(--plate-empty)]";
                            } else if (cell.status === "active_week") {
                              cls = "bg-[var(--plate-empty)]";
                            }
                            return (
                              <span
                                key={pIdx}
                                className={cn("h-2 w-full rounded-[2px]", cls)}
                              />
                            );
                          })}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Legend & Telemetry Tooltip */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-[2px] bg-[var(--accent-volt)] ring-1 ring-inset ring-[var(--accent-volt-border)]" />
            {t.warRoom.legendHit}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-[2px] bg-[var(--accent-volt)] opacity-55 ring-1 ring-inset ring-[var(--accent-volt-border)]" />
            {t.warRoom.legendPartial}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-[2px] bg-[var(--accent-orange)]" />
            {t.warRoom.legendMiss}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-[2px] bg-[var(--plate-pause)]" />
            {t.warRoom.neutralPauseLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-[2px] bg-[var(--plate-empty)]" />
            {t.warRoom.legendFuture}
          </span>
        </div>

        {selected && (
          <div className="surface-elevated px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">{selected.displayName}</span>
            <span className="font-mono-num text-[var(--text-secondary)]">
              W{String(selected.weekIndex + 1).padStart(2, "0")}
            </span>
            <span
              className={cn(
                "font-mono-num font-bold",
                selected.status === "hit" && "text-[var(--accent-volt-text)]",
                selected.status === "partial" && "text-[var(--accent-volt-text)]",
                selected.status === "miss" && "text-[var(--accent-orange)]",
                selected.status === "pause" && "text-[var(--text-secondary)]",
                selected.status === "future" && "text-[var(--text-muted)]"
              )}
            >
              {statusText(selected.status)}
            </span>
            <span className="font-mono-num text-[var(--text-primary)]">
              {(selected.completedUnits / 2).toFixed(1).replace(/\.0$/, "")}/
              {selected.targetWorkouts}
            </span>
            {selected.penaltyCents > 0 && (
              <span className="font-mono-num font-bold text-[var(--accent-orange)]">
                {formatMoney(selected.penaltyCents, pact.currency, locale)}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
