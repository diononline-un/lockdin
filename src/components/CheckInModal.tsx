"use client";

import React, { useMemo, useState } from "react";
import { AlertCircle, Camera, Info, Upload, X } from "lucide-react";
import type { CheckInSource, PactRules, WorkoutCategory } from "@/db/schema";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";
import { WORKOUT_CATEGORIES, computeDefaultCreditUnits } from "@/lib/presets";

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
  const [note, setNote] = useState<string>("");
  const [lateGraceProof, setLateGraceProof] = useState<boolean>(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isAttachMode = Boolean(attachWorkout);
  const creditUnits = computeDefaultCreditUnits(
    category,
    durationMinutes,
    rules.allowHalfCreditWorkouts,
    rules.minDurationMinutes
  );
  const selectedCatMeta = WORKOUT_CATEGORIES.find((c) => c.id === category);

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
        onClose();
      } catch {
        setError(t.common.networkError);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if ((source === "photo" || rules.requirePhotoWithApiSync) && !file) {
      setError(`${t.warRoom.photoLabel} (${t.common.required})`);
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("category", category);
      fd.append("workoutCategory", category);
      fd.append("source", source);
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

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setFile(null);
      setPreviewUrl(null);
      setTitle("");
      setNote("");
      onSuccess();
      onClose();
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto"
    >
      <div className="surface-panel w-full max-w-lg p-5 sm:p-6 flex flex-col gap-4 border-white/15 my-auto max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="checkin-modal-title"
            className="font-display text-xl font-bold text-[#F4F6F8]"
          >
            {isAttachMode ? t.ui.warRoom.attachPhotoBtn : t.warRoom.checkInTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="p-1.5 rounded-lg text-[#98A2B3] hover:text-[#F4F6F8] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {isAttachMode && attachWorkout && (
            <div className="surface-elevated p-3 text-xs text-[#98A2B3]">
              <strong className="text-[#F4F6F8]">{attachWorkout.title}</strong> ·{" "}
              <span className="font-mono-num uppercase">{attachWorkout.workoutCategory}</span>
            </div>
          )}

          {!isAttachMode && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ci-cat" className="text-xs font-semibold text-[#F4F6F8]">
                    {t.warRoom.categoryLabel}
                  </label>
                  <select
                    id="ci-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as WorkoutCategory)}
                    className="input-dark text-xs"
                  >
                    {allowedCategoryDefs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label[locale]} ({c.ruleHint[locale]})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ci-source" className="text-xs font-semibold text-[#F4F6F8]">
                    {t.warRoom.sourceLabel}
                  </label>
                  <select
                    id="ci-source"
                    value={source}
                    onChange={(e) => setSource(e.target.value as CheckInSource)}
                    className="input-dark text-xs"
                  >
                    {(directSources.length > 0 ? directSources : (["photo"] as CheckInSource[])).map((s) => (
                      <option key={s} value={s}>
                        {t.newPact.sources[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(category === "hike" || selectedCatMeta?.proofHint) && (
                <div className="surface-elevated p-3 border border-white/10 flex items-start gap-2 text-xs text-[#98A2B3]">
                  <Info className="w-4 h-4 text-[#C8FF00] shrink-0 mt-0.5" />
                  <span>
                    {category === "hike"
                      ? t.ui.warRoom.allTrailsHint
                      : selectedCatMeta?.proofHint?.[locale]}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ci-duration" className="text-xs font-semibold text-[#F4F6F8]">
                    {t.warRoom.durationLabel}
                  </label>
                  <input
                    id="ci-duration"
                    type="number"
                    min={1}
                    max={720}
                    value={durationMinutes}
                    onChange={(e) =>
                      setDurationMinutes(Math.max(1, Math.min(720, Number(e.target.value) || 1)))
                    }
                    className="input-dark font-mono-num"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-[#98A2B3]">
                    {t.warRoom.creditLabel}
                  </span>
                  <div
                    className={cn(
                      "surface-elevated px-3 py-2.5 font-mono-num text-xs font-bold flex items-center",
                      creditUnits === 2 && "text-[#C8FF00]",
                      creditUnits === 1 && "text-[#C8FF00]/85",
                      creditUnits === 0 && "text-[#FF5A1F]"
                    )}
                  >
                    {creditUnits === 2
                      ? t.ui.warRoom.creditFull
                      : creditUnits === 1
                        ? t.ui.warRoom.creditHalf
                        : t.ui.warRoom.creditNone}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="ci-title" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.warRoom.workoutTitleLabel}
                </label>
                <input
                  id="ci-title"
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t.warRoom.workoutTitlePlaceholder}
                  className="input-dark"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="ci-note" className="text-xs font-semibold text-[#F4F6F8]">
                  {t.warRoom.noteLabel}
                </label>
                <textarea
                  id="ci-note"
                  rows={2}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="input-dark resize-y"
                />
              </div>

              {rules.allowLateGraceProofHours > 0 && (
                <label className="flex items-start gap-2.5 text-xs text-[#F4F6F8] cursor-pointer surface-elevated p-3">
                  <input
                    type="checkbox"
                    checked={lateGraceProof}
                    onChange={(e) => setLateGraceProof(e.target.checked)}
                    className="mt-0.5 accent-[#C8FF00] w-4 h-4 shrink-0"
                  />
                  <span>
                    <strong className="block">
                      {t.warRoom.lateGraceToggle} (+{rules.allowLateGraceProofHours}h)
                    </strong>
                    <span className="text-[11px] text-[#98A2B3]">{t.ui.warRoom.lateGraceHint}</span>
                  </span>
                </label>
              )}
            </>
          )}

          {/* Camera Capture / File Upload */}
          <div className="flex flex-col gap-2">
            <label htmlFor="ci-photo" className="text-xs font-semibold text-[#F4F6F8]">
              {t.warRoom.photoLabel}
            </label>
            <label
              htmlFor="ci-photo"
              className="flex flex-col items-center justify-center gap-2 p-4 rounded-[12px] border border-dashed border-white/20 bg-[#0d0f13] hover:border-[#C8FF00]/60 transition-colors cursor-pointer"
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={t.ui.warRoom.photoPreviewAlt}
                  className="max-h-48 w-auto rounded-lg object-contain"
                />
              ) : (
                <>
                  <Camera className="w-6 h-6 text-[#C8FF00]" />
                  <span className="text-xs text-[#98A2B3]">{file ? file.name : t.warRoom.photoLabel}</span>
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

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs text-[#FF5A1F] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn-ghost text-xs py-2.5 px-4">
              {t.common.cancel}
            </button>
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
          </div>
        </form>
      </div>
    </div>
  );
}
