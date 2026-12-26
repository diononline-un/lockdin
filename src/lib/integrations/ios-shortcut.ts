import { z } from "zod";
import { workoutCategorySchema } from "../presets";
import type { NormalizedExternalWorkout } from "./hevy";

export const iosShortcutPayloadSchema = z.object({
  externalId: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(120).optional(),
  workoutType: z.string().min(1).max(80).optional(),
  category: workoutCategorySchema.optional(),
  performedAt: z.string().datetime().optional(),
  durationMinutes: z.number().finite().min(1).max(720),
  distanceMeters: z.number().finite().min(0).max(500_000).optional(),
  calories: z.number().finite().min(0).max(20_000).optional(),
  note: z.string().max(500).optional(),
});

export type IosShortcutPayload = z.infer<typeof iosShortcutPayloadSchema>;

export function normalizeIosShortcutWorkout(
  payload: IosShortcutPayload
): NormalizedExternalWorkout {
  const performedAt = payload.performedAt ? new Date(payload.performedAt) : new Date();
  const durationMinutes = Math.max(1, Math.round(payload.durationMinutes));
  const fallbackId = `ios_${Math.floor(performedAt.getTime() / 60_000)}_${durationMinutes}`;

  return {
    externalId: payload.externalId?.trim() || fallbackId,
    title: payload.title?.trim() || payload.workoutType?.trim() || "Apple Health Workout",
    note: payload.note ?? null,
    performedAt,
    durationMinutes,
    categoryHint: payload.category,
    metricsJson: {
      durationMinutes,
      ...(typeof payload.distanceMeters === "number"
        ? { distanceMeters: Math.round(payload.distanceMeters) }
        : {}),
      ...(typeof payload.calories === "number"
        ? { calories: Math.round(payload.calories) }
        : {}),
      ...(payload.workoutType ? { workoutType: payload.workoutType } : {}),
    },
  };
}
