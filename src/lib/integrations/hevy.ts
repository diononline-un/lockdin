import type { WorkoutCategory, WorkoutExerciseSummary, WorkoutMetrics } from "../../db/schema";

const HEVY_BASE_URL = "https://api.hevyapp.com/v1";

export interface HevySet {
  type?: string;
  weight_kg?: number | null;
  reps?: number | null;
  duration_seconds?: number | null;
}

export interface HevyExercise {
  title?: string;
  sets?: HevySet[];
}

export interface HevyWorkoutRaw {
  id: string;
  title?: string;
  description?: string | null;
  start_time: string;
  end_time: string;
  exercises?: HevyExercise[];
}

export interface NormalizedExternalWorkout {
  externalId: string;
  title: string;
  note?: string | null;
  performedAt: Date;
  durationMinutes: number;
  categoryHint?: WorkoutCategory;
  metricsJson: WorkoutMetrics;
}

export async function testHevyApiKey(apiKey: string): Promise<boolean> {
  const trimmed = apiKey.trim();
  if (!trimmed) return false;
  const res = await fetch(`${HEVY_BASE_URL}/workouts/count`, {
    headers: { "api-key": trimmed, Accept: "application/json" },
  });
  return res.ok;
}

export async function fetchHevyWorkouts(
  apiKey: string,
  page = 1,
  pageSize = 10
): Promise<HevyWorkoutRaw[]> {
  const url = `${HEVY_BASE_URL}/workouts?page=${Math.max(1, page)}&pageSize=${Math.min(10, Math.max(1, pageSize))}`;
  const res = await fetch(url, {
    headers: { "api-key": apiKey.trim(), Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Hevy API error ${res.status}`);
  }
  const json = (await res.json()) as { workouts?: HevyWorkoutRaw[] };
  return Array.isArray(json.workouts) ? json.workouts : [];
}

/**
 * Fetches a single workout server-side by ID to verify webhook payloads (no `skipVerify` bypass).
 */
export async function fetchHevyWorkoutById(
  apiKey: string,
  workoutId: string
): Promise<HevyWorkoutRaw | null> {
  const safeId = workoutId.trim();
  if (!safeId) return null;
  const res = await fetch(`${HEVY_BASE_URL}/workouts/${encodeURIComponent(safeId)}`, {
    headers: { "api-key": apiKey.trim(), Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Hevy API workout lookup error ${res.status}`);
  }
  const json = (await res.json()) as HevyWorkoutRaw;
  return json && typeof json.id === "string" ? json : null;
}

export function normalizeHevyWorkout(raw: HevyWorkoutRaw): NormalizedExternalWorkout {
  const startMs = new Date(raw.start_time).getTime();
  const endMs = new Date(raw.end_time).getTime();
  const performedAt = Number.isFinite(startMs) ? new Date(startMs) : new Date();
  const durationMinutes =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? Math.max(1, Math.round((endMs - startMs) / 60_000))
      : 45;

  const exercisesRaw = Array.isArray(raw.exercises) ? raw.exercises : [];
  let setCount = 0;
  let totalVolumeKg = 0;
  let topLiftKg = 0;
  let topLiftName: string | undefined;
  const exercises: WorkoutExerciseSummary[] = [];

  for (const ex of exercisesRaw) {
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    const workingSets = sets.filter((s) => s.type !== "warmup");
    let exTop = 0;
    let exVol = 0;

    for (const s of workingSets) {
      const weight = typeof s.weight_kg === "number" && s.weight_kg > 0 ? s.weight_kg : 0;
      const reps = typeof s.reps === "number" && s.reps > 0 ? s.reps : 0;
      setCount++;
      const setVol = weight * reps;
      exVol += setVol;
      totalVolumeKg += setVol;
      if (weight > exTop) exTop = weight;
      if (weight > topLiftKg) {
        topLiftKg = weight;
        topLiftName = ex.title ?? undefined;
      }
    }

    exercises.push({
      name: ex.title ?? "Exercise",
      sets: workingSets.length,
      topWeightKg: Math.round(exTop * 10) / 10,
      totalVolumeKg: Math.round(exVol),
    });
  }

  return {
    externalId: raw.id,
    title: raw.title?.trim() || "Hevy Strength Workout",
    note: raw.description ?? null,
    performedAt,
    durationMinutes,
    categoryHint: "gym",
    metricsJson: {
      durationMinutes,
      exerciseCount: exercises.length,
      setCount,
      totalVolumeKg: Math.round(totalVolumeKg),
      ...(topLiftKg > 0 ? { topLiftKg: Math.round(topLiftKg * 10) / 10 } : {}),
      ...(topLiftName ? { topLiftName } : {}),
      exercises: exercises.slice(0, 20),
      workoutType: "strength",
    },
  };
}
