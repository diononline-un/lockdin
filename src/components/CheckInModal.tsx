"use client";

import React, { useMemo, useState } from "react";
import { AlertCircle, Camera, Info, Upload, X } from "lucide-react";
import type { CheckInSource, PactRules, WorkoutCategory } from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";
import { WORKOUT_CATEGORIES, computeDefaultCreditUnits } from "@/lib/presets";
import { SportIcon } from "./SportIcon";

export interface CheckInModalProps {
  open: boolean;
  onClose: () => void;
  pactId: string;
  rules: PactRules;
  attachWorkout?: {
    id: string;
    title: string;
    workoutCategory: string;
  } | null;
  onSuccess: () => void;
}

const QUICK_DURATIONS = [25, 45, 60, 90] as const;

export function CheckInModal({
  open,
  onClose,
  pactId,
  rules,
  attachWorkout = null,
  onSuccess,
}: CheckInModalProps) {
  const { locale, t } = useI18n();

  const allowedCategoryDefs = useMemo(() => {
    const allowed =
      rules.allowedCategories && rules.allowedCategories.length > 0
        ? new Set<WorkoutCategory>(rules.allowedCategories)
        : null;
    return allowed
      ? WORKOUT_CATEGORIES.filter((c) => allowed.has(c.id))
      : WORKOUT_CATEGORIES;
  }, [rules.allowedCategories]);

  const [category, setCategory] = useState<WorkoutCategory>(
    allowedCategoryDefs[0]?.id ?? "gym"
  );
  const directSources = useMemo(
    () =>
      rules.allowedSources.filter(
        (s): s is "photo" | "manual" => s === "photo" || s === "manual"
      ),
    [rules.allowedSources]
  );

  const [source, setSource] = useState<CheckInSource>(
    directSources.includes("photo") ? "photo" : directSources[0] ?? "photo"
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(45);
  const [title, setTitle] = useState<string>("");
  const [noteOpen, setNoteOpen] = useState<boolean>(false);
  const [note, setNote] = useState<string>("");
  const [lateGraceProof, setLateGraceProof] = useState<boolean>(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const activeCategory = allowedCategoryDefs.some((c) => c.id === category)
    ? category
    : (allowedCategoryDefs[0]?.id ?? "gym");
  const activeSource: CheckInSource = (directSources as readonly CheckInSource[]).includes(source)
    ? source
    : (directSources[0] ?? "photo");

  const isAttachMode = Boolean(attachWorkout);
  const creditUnits = computeDefaultCreditUnits(
    activeCategory,
    durationMinutes,
    rules.allowHalfCreditWorkouts,
    rules.minDurationMinutes
  );
  const selectedCatMeta = WORKOUT_CATEGORIES.find((c) => c.id === activeCategory);

  const handleClose = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setError(null);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (isAttachMode && attachWorkout) {
      if (!file) {
        setError(t.warRoom.photoLabel);
        return;
      }
      setSubmitting(true);
      try {
        const fd = new FormData();
        fd.append("source", "photo");
        fd.append("category", attachWorkout.workoutCategory);
        fd.append("attachToWorkoutId", attachWorkout.id);
        fd.append("photo", file);
        const res = await fetch(`/api/pacts/${pactId}/workouts`, {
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
        onSuccess();
        handleClose();
      } catch {
        setError(t.common.networkError);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (directSources.length === 0) {
      setError(t.ui.warRoom.noDirectProofNotice);
      return;
    }

    if ((activeSource === "photo" || rules.requirePhotoWithApiSync) && !file) {
      setError(`${t.warRoom.photoLabel} (${t.common.required})`);
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("category", activeCategory);
      fd.append("workoutCategory", activeCategory);
      fd.append("source", activeSource);
      fd.append("durationMinutes", String(durationMinutes));
      fd.append(
        "title",
        title.trim() || selectedCatMeta?.label[locale] || "Workout"
      );
      if (note.trim()) fd.append("note", note.trim());
      fd.append("lateGraceProof", lateGraceProof ? "true" : "false");
      if (file) fd.append("photo", file);

      const res = await fetch(`/api/pacts/${pactId}/workouts`, {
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

      setTitle("");
      setNote("");
      setNoteOpen(false);
      onSuccess();
      handleClose();
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 overflow-y-auto"
    >
      <div className="surface-panel w-full max-w-lg p-5 sm:p-6 flex flex-col gap-4 border-[var(--border-strong)] my-auto max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="checkin-modal-title"
            className="font-display text-xl font-bold text-[var(--text-primary)]"
          >
            {isAttachMode ? t.ui.warRoom.attachPhotoBtn : t.warRoom.checkInTitle}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.common.close}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {isAttachMode && attachWorkout && (
            <div className="surface-elevated p-3 text-xs text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">{attachWorkout.title}</strong> ·{" "}
              <span className="font-mono-num">
                {t.newPact.sports[attachWorkout.workoutCategory as WorkoutCategory] ??
                  attachWorkout.workoutCategory}
              </span>
            </div>
          )}

          {!isAttachMode && directSources.length === 0 ? (
            <div className="surface-elevated p-4 border border-[var(--border-subtle)] flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
              <Info className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
              <span className="leading-relaxed">{t.ui.warRoom.noDirectProofNotice}</span>
            </div>
          ) : (
            !isAttachMode && (
            <>
              {/* Tappable SportIcon Tile Grid */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {t.warRoom.categoryLabel}
                  </span>
                  {selectedCatMeta && (
                    <span className="font-mono-num text-[10px] text-[var(--accent-volt-text)]">
                      {selectedCatMeta.ruleHint[locale]}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {allowedCategoryDefs.map((c) => {
                    const selected = activeCategory === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCategory(c.id)}
                        aria-pressed={selected}
                        className={cn(
                          "flex items-center gap-2 p-2.5 rounded-[10px] border text-left transition-colors cursor-pointer",
                          selected
                            ? "bg-[var(--bg-elevated)] border-[var(--accent-volt-border)] ring-1 ring-[var(--accent-volt-border)]"
                            : "bg-[var(--bg-input)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                        )}
                      >
                        <SportIcon
                          category={c.id}
                          size={16}
                          className={cn(
                            "shrink-0",
                            selected
                              ? "text-[var(--accent-volt-text)]"
                              : "text-[var(--text-secondary)]"
                          )}
                        />
                        <span
                          className={cn(
                            "text-xs font-semibold truncate",
                            selected
                              ? "text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)]"
                          )}
                        >
                          {c.label[locale]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(activeCategory === "hike" || selectedCatMeta?.proofHint) && (
                <div className="surface-elevated p-3 border border-[var(--border-subtle)] flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                  <Info className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
                  <span>
                    {activeCategory === "hike"
                      ? t.ui.warRoom.allTrailsHint
                      : selectedCatMeta?.proofHint?.[locale]}
                  </span>
                </div>
              )}

              {/* Duration + Quick Pills + Live Credit Badge */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ci-duration" className="text-xs font-semibold text-[var(--text-primary)]">
                    {t.warRoom.durationLabel}
                  </label>
                  <span className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                    {t.ui.warRoom.quickDurationLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {QUICK_DURATIONS.map((mins) => {
                    const active = durationMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setDurationMinutes(mins)}
                        className={cn(
                          "px-2.5 py-1.5 rounded-lg border font-mono-num text-xs font-bold transition-colors cursor-pointer",
                          active
                            ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                            : "bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        )}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                  <input
                    id="ci-duration"
                    type="number"
                    min={1}
                    max={720}
                    value={durationMinutes}
                    onChange={(e) =>
                      setDurationMinutes(Math.max(1, Math.min(720, Number(e.target.value) || 1)))
                    }
                    className="input-dark font-mono-num w-20 py-1.5 text-xs"
                  />
                  <span
                    className={cn(
                      "ml-auto px-2.5 py-1.5 rounded-lg border font-mono-num text-xs font-bold",
                      creditUnits === 2 &&
                        "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]",
                      creditUnits === 1 &&
                        "bg-[var(--bg-elevated)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]",
                      creditUnits === 0 &&
                        "bg-[var(--accent-orange-soft)] border-[var(--accent-orange-border)] text-[var(--accent-orange)]"
                    )}
                  >
                    {creditUnits === 2
                      ? t.ui.warRoom.creditFull
                      : creditUnits === 1
                        ? t.ui.warRoom.creditHalf
                        : t.ui.warRoom.creditNone}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ci-title" className="text-xs font-semibold text-[var(--text-primary)]">
                    {t.warRoom.workoutTitleLabel}
                  </label>
                  <input
                    id="ci-title"
                    type="text"
                    maxLength={120}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={selectedCatMeta?.label[locale] ?? t.warRoom.workoutTitlePlaceholder}
                    className="input-dark text-xs"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ci-source" className="text-xs font-semibold text-[var(--text-primary)]">
                    {t.warRoom.sourceLabel}
                  </label>
                  <select
                    id="ci-source"
                    value={activeSource}
                    onChange={(e) => setSource(e.target.value as CheckInSource)}
                    className="input-dark text-xs"
                  >
                    {(directSources.length > 0 ? directSources : (["photo"] as CheckInSource[])).map(
                      (s) => (
                        <option key={s} value={s}>
                          {t.newPact.sources[s]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setNoteOpen((v) => !v)}
                  className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {noteOpen ? t.ui.warRoom.hideNoteBtn : t.ui.warRoom.addNoteBtn}
                </button>
                {noteOpen && (
                  <div className="flex flex-col gap-1.5 mt-2">
                    <label htmlFor="ci-note" className="text-xs font-semibold text-[var(--text-primary)]">
                      {t.warRoom.noteLabel}
                    </label>
                    <textarea
                      id="ci-note"
                      rows={2}
                      maxLength={500}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="input-dark resize-y text-xs"
                    />
                  </div>
                )}
              </div>

              {rules.allowLateGraceProofHours > 0 && (
                <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] cursor-pointer surface-elevated p-3">
                  <input
                    type="checkbox"
                    checked={lateGraceProof}
                    onChange={(e) => setLateGraceProof(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
                  />
                  <span>
                    <strong className="block">
                      {t.warRoom.lateGraceToggle} (+{rules.allowLateGraceProofHours}h)
                    </strong>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {t.ui.warRoom.lateGraceHint}
                    </span>
                  </span>
                </label>
              )}
            </>
          ))}

          {/* Camera Capture / File Upload */}
          {(isAttachMode || directSources.length > 0) && (
            <div className="flex flex-col gap-2">
              <label htmlFor="ci-photo" className="text-xs font-semibold text-[var(--text-primary)]">
                {t.warRoom.photoLabel}
              </label>
              <label
                htmlFor="ci-photo"
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-[12px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)] hover:border-[var(--accent-volt-border)] transition-colors cursor-pointer"
              >
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={t.ui.warRoom.photoPreviewAlt}
                    className="max-h-48 w-auto rounded-lg object-contain"
                  />
                ) : (
                  <>
                    <Camera className="w-6 h-6 text-[var(--accent-volt-text)]" />
                    <span className="text-xs text-[var(--text-secondary)]">
                      {file ? file.name : t.warRoom.photoLabel}
                    </span>
                  </>
                )}
                <input
                  id="ci-photo"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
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

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={handleClose} className="btn-ghost text-xs py-2.5 px-4">
              {t.common.cancel}
            </button>
            {(isAttachMode || directSources.length > 0) && (
              <button type="submit" disabled={submitting} className="btn-volt text-xs py-2.5 px-5">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {submitting
                    ? t.ui.warRoom.uploading
                    : isAttachMode
                      ? t.ui.warRoom.attachPhotoBtn
                      : t.warRoom.submitCheckInBtn}
                </span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
