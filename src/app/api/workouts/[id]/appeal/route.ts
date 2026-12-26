import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { activityEvents, workouts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError, parseJsonBody } from "../../../_lib/http";

const appealSchema = z.object({
  appealNote: z.string().trim().min(1).max(1000),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id: workoutId } = await context.params;
    if (!isValidUuid(workoutId)) {
      return jsonError("INVALID_ID", 400, "Invalid workout ID.");
    }

    const body = await parseJsonBody(request, appealSchema);
    if (!body.ok) return body.response;

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(workouts)
        .where(eq(workouts.id, workoutId))
        .for("update")
        .limit(1);

      if (rows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Workout not found." };
      }
      const workout = rows[0];

      if (workout.userId !== user.id) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only the workout owner can submit an appeal.",
        };
      }

      if (workout.status !== "disputed") {
        return {
          error: "NOT_DISPUTED" as const,
          status: 409,
          message: "Only disputed workouts can be appealed.",
        };
      }

      const [updated] = await tx
        .update(workouts)
        .set({
          appealNote: body.data.appealNote,
          appealedAt: now,
          updatedAt: now,
        })
        .where(eq(workouts.id, workoutId))
        .returning();

      await tx.insert(activityEvents).values({
        pactId: workout.pactId,
        userId: user.id,
        eventType: "workout_appealed",
        payloadJson: {
          workoutId,
          weekIndex: workout.weekIndex,
          status: "disputed",
        },
      });

      return { ok: true as const, workout: updated };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    const { photoStorageKey: _k, ...safeWorkout } = result.workout;
    return NextResponse.json({
      ok: true,
      workout: { ...safeWorkout, hasPhoto: Boolean(_k) },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
