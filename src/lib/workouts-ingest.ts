import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "../db";
import {
  activityEvents,
  pactMembers,
  pacts,
  users,
  weeklyEvaluations,
  workouts,
  type CheckInSource,
  type WorkoutCategory,
  type WorkoutMetrics,
} from "../db/schema";
import { getWeekIndexForDate } from "./engine/evaluator";
import type { NormalizedExternalWorkout } from "./integrations/hevy";
import { computeDefaultCreditUnits, isCategoryAllowed } from "./presets";

const MAX_WORKOUT_AGE_MS = 48 * 60 * 60 * 1000; // 48 hours [H-02]
const MAX_FUTURE_SKEW_MS = 15 * 60 * 1000; // 15 minutes [H-02]

function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; cause?: unknown };
  if (rec.code === "23505") return true;
  if (rec.cause && typeof rec.cause === "object") {
    return (rec.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

/**
 * Deterministically maps workout titles/sport hints to one of the 10 canonical categories.
 */
export function inferCategoryFromWorkout(
  title: string,
  sportHint?: string | WorkoutCategory | null
): WorkoutCategory {
  const combined = `${sportHint ?? ""} ${title}`.toLowerCase();

  if (combined.includes("pilates") || combined.includes("reformer")) return "pilates";
  if (combined.includes("yoga") || combined.includes("mobility") || combined.includes("stretch")) {
    return "yoga";
  }
  if (combined.includes("hike") || combined.includes("trail") || combined.includes("wander")) {
    return "hike";
  }
  if (combined.includes("climb") || combined.includes("boulder") || combined.includes("kletter")) {
    return "climb";
  }
  if (
    combined.includes("padel") ||
    combined.includes("tennis") ||
    combined.includes("squash") ||
    combined.includes("badminton") ||
    combined.includes("racket")
  ) {
    return "racket";
  }
  if (combined.includes("swim") || combined.includes("schwimm") || combined.includes("pool")) {
    return "swim";
  }
  if (
    combined.includes("dance") ||
    combined.includes("tanz") ||
    combined.includes("box") ||
    combined.includes("soccer") ||
    combined.includes("football") ||
    combined.includes("basketball") ||
    combined.includes("team")
  ) {
    return "dance";
  }
  if (combined.includes("home") || combined.includes("bodyweight") || combined.includes("living room")) {
    return "home";
  }
  if (
    combined.includes("run") ||
    combined.includes("jog") ||
    combined.includes("ride") ||
    combined.includes("cycl") ||
    combined.includes("bike") ||
    combined.includes("hiit") ||
    combined.includes("cardio") ||
    combined.includes("row") ||
    combined.includes("erg") ||
    combined.includes("spin")
  ) {
    return "cardio";
  }

  return "gym";
}

function getLocalDateInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export interface IngestExternalResult {
  ok: boolean;
  error?: "USER_NOT_FOUND" | "WORKOUT_TOO_OLD" | "WORKOUT_IN_FUTURE";
  inserted: number;
  merged: number;
  skipped: number;
  results: Array<{
    pactId: string;
    outcome:
      | "inserted"
      | "merged"
      | "duplicate"
      | "source_disallowed"
      | "category_disallowed"
      | "out_of_pact_range"
      | "week_already_finalized";
    workoutId?: string;
  }>;
}

/**
 * Ingests an external API workout into all eligible active pacts for the user ([H-02]).
 * Enforces strict timestamp freshness (<=48h old, <=15m future), finalized-week locking,
 * cross-source ±30m deduplication merging, and photo-requirement status flagging.
 */
export async function ingestExternalWorkout(params: {
  userId: string;
  source: Exclude<CheckInSource, "photo" | "manual">;
  normalized: NormalizedExternalWorkout;
  now?: Date;
}): Promise<IngestExternalResult> {
  const now = params.now ?? new Date();
  const performedMs = params.normalized.performedAt.getTime();

  // CRITICAL [H-02]: Reject backdated (>48h) or future-dated (>15m) external workouts.
  if (now.getTime() - performedMs > MAX_WORKOUT_AGE_MS) {
    return {
      ok: false,
      error: "WORKOUT_TOO_OLD",
      inserted: 0,
      merged: 0,
      skipped: 0,
      results: [],
    };
  }
  if (performedMs - now.getTime() > MAX_FUTURE_SKEW_MS) {
    return {
      ok: false,
      error: "WORKOUT_IN_FUTURE",
      inserted: 0,
      merged: 0,
      skipped: 0,
      results: [],
    };
  }

  const userRows = await db
    .select({ id: users.id, timezone: users.timezone })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);

  if (userRows.length === 0) {
    return {
      ok: false,
      error: "USER_NOT_FOUND",
      inserted: 0,
      merged: 0,
      skipped: 0,
      results: [],
    };
  }

  const localDate = getLocalDateInTimezone(params.normalized.performedAt, userRows[0].timezone);
  const category = inferCategoryFromWorkout(
    params.normalized.title,
    params.normalized.categoryHint ?? params.normalized.metricsJson.workoutType
  );

  const memberships = await db
    .select({ pact: pacts, member: pactMembers })
    .from(pactMembers)
    .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
    .where(
      and(
        eq(pactMembers.userId, params.userId),
        eq(pactMembers.status, "active"),
        eq(pacts.status, "active")
      )
    );

  let inserted = 0;
  let merged = 0;
  let skipped = 0;
  const results: IngestExternalResult["results"] = [];

  for (const { pact } of memberships) {
    const rules = pact.rulesJson;

    if (!rules.allowedSources.includes(params.source)) {
      skipped++;
      results.push({ pactId: pact.id, outcome: "source_disallowed" });
      continue;
    }

    if (!isCategoryAllowed(rules, category)) {
      skipped++;
      results.push({ pactId: pact.id, outcome: "category_disallowed" });
      continue;
    }

    const weekIndex = getWeekIndexForDate(pact.startDate, localDate);
    if (weekIndex < 0 || weekIndex >= pact.durationWeeks) {
      skipped++;
      results.push({ pactId: pact.id, outcome: "out_of_pact_range" });
      continue;
    }

    // Wrap per-pact idempotency check, dedup merge, and insert in a transaction (RT-M07).
    try {
      const txResult = await db.transaction(async (tx) => {
        // CRITICAL [H-02]: Never ingest into an already-finalized week.
        const existingEval = await tx
          .select({ id: weeklyEvaluations.id })
          .from(weeklyEvaluations)
          .where(
            and(
              eq(weeklyEvaluations.pactId, pact.id),
              eq(weeklyEvaluations.userId, params.userId),
              eq(weeklyEvaluations.weekIndex, weekIndex)
            )
          )
          .limit(1);

        if (existingEval.length > 0) {
          return { outcome: "week_already_finalized" as const };
        }

        // Exact external ID idempotency check.
        const dupRows = await tx
          .select({ id: workouts.id })
          .from(workouts)
          .where(
            and(
              eq(workouts.pactId, pact.id),
              eq(workouts.source, params.source),
              eq(workouts.externalId, params.normalized.externalId)
            )
          )
          .limit(1);

        if (dupRows.length > 0) {
          return { outcome: "duplicate" as const, workoutId: dupRows[0].id };
        }

        // Cross-source deduplication window (default ±30 minutes).
        // CRITICAL [RT-H10]: Exclude disputed, pending_approval, and voided workouts.
        const dedupMs = Math.max(0, rules.dedupWindowMinutes) * 60 * 1000;
        const windowStart = new Date(performedMs - dedupMs);
        const windowEnd = new Date(performedMs + dedupMs);

        const nearbyRows =
          dedupMs > 0
            ? await tx
                .select()
                .from(workouts)
                .where(
                  and(
                    eq(workouts.pactId, pact.id),
                    eq(workouts.userId, params.userId),
                    inArray(workouts.status, ["verified", "pending_photo"]),
                    gte(workouts.performedAt, windowStart),
                    lte(workouts.performedAt, windowEnd)
                  )
                )
                .limit(1)
            : [];

        if (nearbyRows.length > 0) {
          const target = nearbyRows[0];
          const mergedDuration = Math.max(
            target.durationMinutes,
            params.normalized.durationMinutes
          );
          // Do not upgrade creditUnits above an unverified pending_photo record when photo sync is required.
          const mergedCredit =
            rules.requirePhotoWithApiSync && target.status === "pending_photo"
              ? target.creditUnits
              : Math.max(
                  target.creditUnits,
                  computeDefaultCreditUnits(
                    target.workoutCategory,
                    mergedDuration,
                    rules.allowHalfCreditWorkouts,
                    rules.minDurationMinutes
                  )
                );
          const prevSources = target.metricsJson?.mergedSources ?? [target.source];
          const mergedSources = Array.from(
            new Set<CheckInSource>([...prevSources, params.source])
          );
          const mergedMetrics: WorkoutMetrics = {
            ...params.normalized.metricsJson,
            ...target.metricsJson,
            durationMinutes: mergedDuration,
            mergedSources,
            ...(params.normalized.metricsJson.totalVolumeKg
              ? {
                  totalVolumeKg: Math.max(
                    target.metricsJson?.totalVolumeKg ?? 0,
                    params.normalized.metricsJson.totalVolumeKg
                  ),
                }
              : {}),
            ...(params.normalized.metricsJson.distanceMeters
              ? {
                  distanceMeters: Math.max(
                    target.metricsJson?.distanceMeters ?? 0,
                    params.normalized.metricsJson.distanceMeters
                  ),
                }
              : {}),
          };

          await tx
            .update(workouts)
            .set({
              durationMinutes: mergedDuration,
              creditUnits: mergedCredit,
              metricsJson: mergedMetrics,
              updatedAt: now,
            })
            .where(eq(workouts.id, target.id));

          await tx.insert(activityEvents).values({
            pactId: pact.id,
            userId: params.userId,
            eventType: "workout_merged",
            payloadJson: {
              workoutId: target.id,
              source: params.source,
              weekIndex,
            },
          });

          return { outcome: "merged" as const, workoutId: target.id };
        }

        const creditUnits = computeDefaultCreditUnits(
          category,
          params.normalized.durationMinutes,
          rules.allowHalfCreditWorkouts,
          rules.minDurationMinutes
        );
        const status = rules.requirePhotoWithApiSync ? "pending_photo" : "verified";

        const [created] = await tx
          .insert(workouts)
          .values({
            pactId: pact.id,
            userId: params.userId,
            weekIndex,
            localDate,
            performedAt: params.normalized.performedAt,
            source: params.source,
            workoutCategory: category,
            creditUnits,
            externalId: params.normalized.externalId,
            title: params.normalized.title,
            note: params.normalized.note ?? null,
            durationMinutes: params.normalized.durationMinutes,
            metricsJson: {
              ...params.normalized.metricsJson,
              mergedSources: [params.source],
            },
            status,
          })
          .returning({ id: workouts.id });

        await tx.insert(activityEvents).values({
          pactId: pact.id,
          userId: params.userId,
          eventType: "workout_synced",
          payloadJson: {
            workoutId: created.id,
            source: params.source,
            weekIndex,
            status,
          },
        });

        return { outcome: "inserted" as const, workoutId: created.id };
      });

      if (txResult.outcome === "inserted") {
        inserted++;
      } else if (txResult.outcome === "merged") {
        merged++;
      } else {
        skipped++;
      }
      results.push({ pactId: pact.id, ...txResult });
    } catch (err) {
      if (isUniqueViolationError(err)) {
        skipped++;
        results.push({ pactId: pact.id, outcome: "duplicate" });
        continue;
      }
      throw err;
    }
  }

  return {
    ok: true,
    inserted,
    merged,
    skipped,
    results,
  };
}
