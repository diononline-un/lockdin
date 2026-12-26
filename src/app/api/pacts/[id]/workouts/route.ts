import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { activityEvents, pactMembers, pacts, weeklyEvaluations, workouts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import {
  getWeekBounds,
  getWeekIndexForDate,
  isWithinLateGraceWindow,
} from "@/lib/engine/evaluator";
import { isValidUuid } from "@/lib/media-security";
import {
  computeDefaultCreditUnits,
  isCategoryAllowed,
  workoutCategorySchema,
} from "@/lib/presets";
import {
  buildWorkoutPhotoKey,
  deleteStorageObject,
  processAndStripImage,
  saveStorageObject,
} from "@/lib/storage";
import {
  getLocalDateInTimezone,
  handleRouteError,
  isPgUniqueViolation,
  jsonError,
} from "../../../_lib/http";

const manualWorkoutMetaSchema = z.object({
  source: z.enum(["photo", "manual"]),
  category: workoutCategorySchema.default("gym"),
  title: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(500).optional(),
  durationMinutes: z.coerce.number().int().min(1).max(720).default(45),
  lateGraceProof: z.boolean().optional(),
  attachToWorkoutId: z.string().trim().optional(),
});

const DISALLOWED_SOURCE_ERROR =
  'Direct workout creation only allows source "photo" or "manual". Use verified API webhooks for Hevy, Strava, or Apple Health.';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  let savedStorageKey: string | null = null;
  try {
    const user = await requireSessionUser();
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const MAX_UPLOAD_BYTES = 15_000_000;
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
        return jsonError("PAYLOAD_TOO_LARGE", 413, "Upload payload exceeds the 15 MB limit.");
      }
    }

    const contentType = request.headers.get("content-type") ?? "";
    let rawFields: Record<string, unknown> = {};
    let photoFile: File | null = null;

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const formData = await request.formData();
      const fileEntry = formData.get("photo") ?? formData.get("file");
      if (fileEntry instanceof File && fileEntry.size > 0) {
        if (fileEntry.size > MAX_UPLOAD_BYTES) {
          return jsonError("PAYLOAD_TOO_LARGE", 413, "Photo file exceeds the 15 MB limit.");
        }
        photoFile = fileEntry;
      }
      const sourceRaw = formData.get("source");
      const categoryRaw = formData.get("category") ?? formData.get("workoutCategory");
      const titleRaw = formData.get("title");
      const noteRaw = formData.get("note");
      const durationRaw = formData.get("durationMinutes");
      const lateGraceRaw = formData.get("lateGraceProof");
      const attachRaw = formData.get("attachToWorkoutId");

      rawFields = {
        source: typeof sourceRaw === "string" ? sourceRaw.trim() : photoFile ? "photo" : undefined,
        ...(typeof categoryRaw === "string" && categoryRaw.trim()
          ? { category: categoryRaw.trim() }
          : {}),
        ...(typeof titleRaw === "string" && titleRaw.trim() ? { title: titleRaw.trim() } : {}),
        ...(typeof noteRaw === "string" ? { note: noteRaw.trim() } : {}),
        ...(typeof durationRaw === "string" && durationRaw.trim()
          ? { durationMinutes: durationRaw.trim() }
          : {}),
        ...(lateGraceRaw === "true" || lateGraceRaw === "1" ? { lateGraceProof: true } : {}),
        ...(typeof attachRaw === "string" && attachRaw.trim()
          ? { attachToWorkoutId: attachRaw.trim() }
          : {}),
      };
    } else {
      let json: unknown;
      try {
        json = await request.json();
      } catch {
        return jsonError("INVALID_JSON", 400, "Request body must be valid JSON or multipart/form-data.");
      }
      if (json && typeof json === "object") {
        const obj = json as Record<string, unknown>;
        rawFields = {
          ...obj,
          ...(obj.workoutCategory && !obj.category ? { category: obj.workoutCategory } : {}),
        };
      }
    }

    // Strict source allowlist check before full schema parse so API spoofing returns explicit error.
    if (rawFields.attachToWorkoutId === undefined && rawFields.source !== "photo" && rawFields.source !== "manual") {
      return jsonError("SOURCE_FORBIDDEN", 400, DISALLOWED_SOURCE_ERROR);
    }

    const parsedMeta = manualWorkoutMetaSchema.safeParse({
      ...rawFields,
      source: rawFields.source ?? "photo",
    });
    if (!parsedMeta.success) {
      return jsonError(
        "VALIDATION_ERROR",
        400,
        parsedMeta.error.issues[0]?.message ?? "Invalid workout payload."
      );
    }
    const data = parsedMeta.data;

    const pactRows = await db.select().from(pacts).where(eq(pacts.id, pactId)).limit(1);
    if (pactRows.length === 0) {
      return jsonError("NOT_FOUND", 404, "Pact not found.");
    }
    const pact = pactRows[0];

    if (pact.status !== "active") {
      return jsonError("PACT_NOT_ACTIVE", 409, "Workouts can only be logged in active pacts.");
    }

    const memberRows = await db
      .select()
      .from(pactMembers)
      .where(and(eq(pactMembers.pactId, pactId), eq(pactMembers.userId, user.id)))
      .limit(1);

    if (memberRows.length === 0 || memberRows[0].status !== "active") {
      return jsonError("FORBIDDEN", 403, "Only active pact members can log workouts.");
    }

    const rules = pact.rulesJson;
    const now = new Date();

    // Branch A: Attach photo proof to an existing `pending_photo` API workout.
    if (data.attachToWorkoutId) {
      if (!isValidUuid(data.attachToWorkoutId)) {
        return jsonError("INVALID_ID", 400, "Invalid attachToWorkoutId.");
      }
      if (!photoFile) {
        return jsonError("PHOTO_REQUIRED", 400, "A photo file is required to verify this workout.");
      }

      const targetRows = await db
        .select()
        .from(workouts)
        .where(
          and(
            eq(workouts.id, data.attachToWorkoutId),
            eq(workouts.pactId, pactId),
            eq(workouts.userId, user.id)
          )
        )
        .limit(1);

      if (targetRows.length === 0) {
        return jsonError("NOT_FOUND", 404, "Target workout not found.");
      }
      const target = targetRows[0];
      if (target.status !== "pending_photo") {
        return jsonError(
          "INVALID_WORKOUT_STATUS",
          409,
          "Photo attachment is only allowed for pending_photo workouts."
        );
      }

      const evalExists = await db
        .select({ id: weeklyEvaluations.id })
        .from(weeklyEvaluations)
        .where(
          and(
            eq(weeklyEvaluations.pactId, pactId),
            eq(weeklyEvaluations.userId, user.id),
            eq(weeklyEvaluations.weekIndex, target.weekIndex)
          )
        )
        .limit(1);

      if (evalExists.length > 0) {
        return jsonError("WEEK_ALREADY_FINALIZED", 409, "Cannot attach photo to a finalized week.");
      }

      const rawBuffer = Buffer.from(await photoFile.arrayBuffer());
      let processed;
      try {
        processed = await processAndStripImage(rawBuffer);
      } catch (err) {
        return jsonError(
          "INVALID_IMAGE",
          400,
          err instanceof Error ? err.message : "Failed to process image."
        );
      }

      const dupPhoto = await db
        .select({ id: workouts.id })
        .from(workouts)
        .where(and(eq(workouts.pactId, pactId), eq(workouts.photoSha256, processed.sha256)))
        .limit(1);

      if (dupPhoto.length > 0) {
        return jsonError(
          "DUPLICATE_PHOTO",
          409,
          "This photo has already been submitted in this pact."
        );
      }

      const fileId = crypto.randomUUID();
      const key = buildWorkoutPhotoKey(pactId, user.id, fileId, processed.extension);
      await saveStorageObject(key, processed.buffer, processed.mimeType);
      savedStorageKey = key;

      const [updated] = await db.transaction(async (tx) => {
        const rows = await tx
          .update(workouts)
          .set({
            photoStorageKey: key,
            photoSha256: processed.sha256,
            status: "verified",
            updatedAt: now,
          })
          .where(and(eq(workouts.id, target.id), eq(workouts.status, "pending_photo")))
          .returning();

        if (rows.length > 0) {
          await tx.insert(activityEvents).values({
            pactId,
            userId: user.id,
            eventType: "workout_photo_attached",
            payloadJson: {
              workoutId: target.id,
              weekIndex: target.weekIndex,
              status: "verified",
            },
          });
        }
        return rows;
      });

      if (!updated) {
        await deleteStorageObject(key).catch(() => {});
        return jsonError("INVALID_WORKOUT_STATUS", 409, "Workout status changed concurrently.");
      }

      const { photoStorageKey: _k, ...safeWorkout } = updated;
      return NextResponse.json({
        ok: true,
        workout: { ...safeWorkout, hasPhoto: Boolean(_k) },
      });
    }

    // Branch B: Create a brand-new `photo` or `manual` workout.
    if (data.source !== "photo" && data.source !== "manual") {
      return jsonError("SOURCE_FORBIDDEN", 400, DISALLOWED_SOURCE_ERROR);
    }

    if (!rules.allowedSources.includes(data.source)) {
      return jsonError(
        "SOURCE_DISALLOWED",
        400,
        `Check-in source "${data.source}" is not allowed by this pact.`
      );
    }

    if (!isCategoryAllowed(rules, data.category)) {
      return jsonError(
        "CATEGORY_DISALLOWED",
        400,
        `Workout category "${data.category}" is not allowed by this pact.`
      );
    }

    if (data.durationMinutes < rules.minDurationMinutes) {
      return jsonError(
        "DURATION_TOO_SHORT",
        400,
        `Workout duration must be at least ${rules.minDurationMinutes} minutes for this pact.`
      );
    }

    if (data.source === "photo" && !photoFile) {
      return jsonError("PHOTO_REQUIRED", 400, "A proof photo is required when source is \"photo\".");
    }

    const todayLocal = getLocalDateInTimezone(now, user.timezone);
    let weekIndex = getWeekIndexForDate(pact.startDate, todayLocal);
    let localDate = todayLocal;
    let lateGraceProof = false;

    if (data.lateGraceProof) {
      const prevWeekIndex = weekIndex - 1;
      if (
        prevWeekIndex < 0 ||
        !isWithinLateGraceWindow(
          pact.startDate,
          prevWeekIndex,
          rules.allowLateGraceProofHours,
          now
        )
      ) {
        return jsonError(
          "LATE_GRACE_EXPIRED",
          400,
          "The late-grace proof window for the previous week has expired."
        );
      }
      weekIndex = prevWeekIndex;
      localDate = getWeekBounds(pact.startDate, prevWeekIndex).endDate;
      lateGraceProof = true;
    }

    if (weekIndex < 0 || weekIndex >= pact.durationWeeks) {
      return jsonError(
        "OUT_OF_PACT_RANGE",
        400,
        "Current date is outside the active pact schedule."
      );
    }

    const existingEval = await db
      .select({ id: weeklyEvaluations.id })
      .from(weeklyEvaluations)
      .where(
        and(
          eq(weeklyEvaluations.pactId, pactId),
          eq(weeklyEvaluations.userId, user.id),
          eq(weeklyEvaluations.weekIndex, weekIndex)
        )
      )
      .limit(1);

    if (existingEval.length > 0) {
      return jsonError(
        "WEEK_ALREADY_FINALIZED",
        409,
        "This week has already been finalized."
      );
    }

    let photoStorageKey: string | null = null;
    let photoSha256: string | null = null;

    if (photoFile) {
      const rawBuffer = Buffer.from(await photoFile.arrayBuffer());
      let processed;
      try {
        processed = await processAndStripImage(rawBuffer);
      } catch (err) {
        return jsonError(
          "INVALID_IMAGE",
          400,
          err instanceof Error ? err.message : "Failed to process image."
        );
      }

      const dupPhoto = await db
        .select({ id: workouts.id })
        .from(workouts)
        .where(and(eq(workouts.pactId, pactId), eq(workouts.photoSha256, processed.sha256)))
        .limit(1);

      if (dupPhoto.length > 0) {
        return jsonError(
          "DUPLICATE_PHOTO",
          409,
          "Duplicate workout photo detected in this pact."
        );
      }

      const fileId = crypto.randomUUID();
      const key = buildWorkoutPhotoKey(pactId, user.id, fileId, processed.extension);
      await saveStorageObject(key, processed.buffer, processed.mimeType);
      savedStorageKey = key;
      photoStorageKey = key;
      photoSha256 = processed.sha256;
    }

    const creditUnits = computeDefaultCreditUnits(
      data.category,
      data.durationMinutes,
      rules.allowHalfCreditWorkouts,
      rules.minDurationMinutes
    );
    const status =
      data.source === "manual" && rules.manualRequiresApproval
        ? "pending_approval"
        : "verified";

    const [created] = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(workouts)
        .values({
          pactId,
          userId: user.id,
          weekIndex,
          localDate,
          performedAt: now,
          source: data.source,
          workoutCategory: data.category,
          creditUnits,
          title:
            data.title ??
            `${data.category.charAt(0).toUpperCase()}${data.category.slice(1)} Check-In`,
          note: data.note || null,
          durationMinutes: data.durationMinutes,
          photoStorageKey,
          photoSha256,
          metricsJson: {
            durationMinutes: data.durationMinutes,
            mergedSources: [data.source],
          },
          status,
          lateGraceProof,
        })
        .returning();

      await tx.insert(activityEvents).values({
        pactId,
        userId: user.id,
        eventType: "workout_logged",
        payloadJson: {
          workoutId: rows[0].id,
          source: data.source,
          weekIndex,
          status,
        },
      });

      return rows;
    });

    const { photoStorageKey: _k, ...safeWorkout } = created;
    return NextResponse.json(
      { ok: true, workout: { ...safeWorkout, hasPhoto: Boolean(_k) } },
      { status: 201 }
    );
  } catch (err) {
    if (savedStorageKey) {
      await deleteStorageObject(savedStorageKey).catch(() => {});
    }
    if (isPgUniqueViolation(err)) {
      return jsonError(
        "DUPLICATE_PHOTO",
        409,
        "Duplicate workout photo detected in this pact."
      );
    }
    return handleRouteError(err);
  }
}
