import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { weeklyEvaluations, workouts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { deleteStorageObject } from "@/lib/storage";
import { handleRouteError, jsonError } from "../../_lib/http";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid workout ID.");
    }

    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(workouts)
        .where(eq(workouts.id, id))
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
          message: "You can only delete your own workouts.",
        };
      }

      const evalRows = await tx
        .select({ id: weeklyEvaluations.id })
        .from(weeklyEvaluations)
        .where(
          and(
            eq(weeklyEvaluations.pactId, workout.pactId),
            eq(weeklyEvaluations.userId, user.id),
            eq(weeklyEvaluations.weekIndex, workout.weekIndex)
          )
        )
        .limit(1);

      if (evalRows.length > 0) {
        return {
          error: "WEEK_ALREADY_FINALIZED" as const,
          status: 409,
          message: "Cannot delete a workout after its week has been finalized.",
        };
      }

      await tx.delete(workouts).where(eq(workouts.id, id));
      return { ok: true as const, photoStorageKey: workout.photoStorageKey };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    if (result.photoStorageKey) {
      await deleteStorageObject(result.photoStorageKey).catch(() => {});
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
