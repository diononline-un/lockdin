import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  activityEvents,
  pactMembers,
  pacts,
  weeklyEvaluations,
  workouts,
  workoutVotes,
  type WorkoutStatus,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError, parseJsonBody } from "../../../_lib/http";

const workoutVoteSchema = z.object({
  vote: z.enum(["approve", "veto"]),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Peer verification & veto route ([K-07]):
 * - Only active non-owner pact members before week finalization may vote.
 * - Single veto below quorum NEVER voids or disputes a verified workout.
 * - Approve votes heal `disputed` / `pending_approval` back to `verified`.
 * - 1v1 LIM forbids unilateral opponent veto causing monetary penalty (`disputed` only, never `voided`).
 */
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

    const body = await parseJsonBody(request, workoutVoteSchema);
    if (!body.ok) return body.response;

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const workoutRows = await tx
        .select()
        .from(workouts)
        .where(eq(workouts.id, workoutId))
        .for("update")
        .limit(1);

      if (workoutRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Workout not found." };
      }
      const workout = workoutRows[0];

      if (workout.userId === user.id) {
        return {
          error: "SELF_VOTE_FORBIDDEN" as const,
          status: 403,
          message: "You cannot vote on your own workout.",
        };
      }

      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.id, workout.pactId))
        .limit(1);
      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Pact not found." };
      }
      const pact = pactRows[0];
      const rules = pact.rulesJson;

      const activeMembers = await tx
        .select({ userId: pactMembers.userId })
        .from(pactMembers)
        .where(
          and(eq(pactMembers.pactId, pact.id), eq(pactMembers.status, "active"))
        );

      const voterIsActive = activeMembers.some((m) => m.userId === user.id);
      if (!voterIsActive) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only active pact members can vote on workouts.",
        };
      }

      const evalRows = await tx
        .select({ id: weeklyEvaluations.id })
        .from(weeklyEvaluations)
        .where(
          and(
            eq(weeklyEvaluations.pactId, pact.id),
            eq(weeklyEvaluations.userId, workout.userId),
            eq(weeklyEvaluations.weekIndex, workout.weekIndex)
          )
        )
        .limit(1);

      if (evalRows.length > 0) {
        return {
          error: "WEEK_ALREADY_FINALIZED" as const,
          status: 409,
          message: "Voting is closed because this week has already been finalized.",
        };
      }

      if (
        body.data.vote === "veto" &&
        rules.peerVetoWindowHours > 0 &&
        now.getTime() - workout.performedAt.getTime() >
          rules.peerVetoWindowHours * 60 * 60 * 1000
      ) {
        return {
          error: "VETO_WINDOW_CLOSED" as const,
          status: 400,
          message: "The peer veto window for this workout has closed.",
        };
      }

      await tx
        .insert(workoutVotes)
        .values({
          workoutId,
          voterId: user.id,
          vote: body.data.vote,
          reason: body.data.reason || null,
        })
        .onConflictDoUpdate({
          target: [workoutVotes.workoutId, workoutVotes.voterId],
          set: {
            vote: body.data.vote,
            reason: body.data.reason || null,
            createdAt: now,
          },
        });

      const activeVoterIds = new Set(
        activeMembers.filter((m) => m.userId !== workout.userId).map((m) => m.userId)
      );
      const otherActiveCount = activeVoterIds.size;

      const allVotes = await tx
        .select()
        .from(workoutVotes)
        .where(eq(workoutVotes.workoutId, workoutId));

      let approveCount = 0;
      let vetoCount = 0;
      for (const v of allVotes) {
        if (!activeVoterIds.has(v.voterId)) continue;
        if (v.vote === "approve") approveCount++;
        if (v.vote === "veto") vetoCount++;
      }

      // Compute quorum so a single veto below quorum never voids a workout.
      const quorum =
        otherActiveCount >= 2
          ? Math.max(2, Math.ceil((otherActiveCount * rules.peerVetoThresholdPct) / 100))
          : 1;

      const is1v1Lim =
        pact.stakeMode === "locked_in_mode" && activeMembers.length <= 2;

      let nextStatus: WorkoutStatus = workout.status;

      if (is1v1Lim && vetoCount > 0 && vetoCount > approveCount) {
        // CRITICAL [K-07]: 1v1 LIM forbids unilateral opponent veto auto-voiding workouts.
        nextStatus = "disputed";
      } else if (vetoCount >= quorum && vetoCount > approveCount) {
        if (
          pact.stakeMode === "ez_mode" &&
          !workout.appealedAt &&
          otherActiveCount >= 2 &&
          vetoCount > quorum
        ) {
          nextStatus = "voided";
        } else {
          nextStatus = "disputed";
        }
      } else if (
        approveCount > 0 &&
        approveCount >= vetoCount &&
        (workout.status === "disputed" || workout.status === "pending_approval")
      ) {
        // Healing rule: peer approvals restore disputed / pending_approval -> verified.
        nextStatus = "verified";
      }

      if (nextStatus !== workout.status) {
        await tx
          .update(workouts)
          .set({ status: nextStatus, updatedAt: now })
          .where(eq(workouts.id, workoutId));

        await tx.insert(activityEvents).values({
          pactId: pact.id,
          userId: user.id,
          eventType: "workout_status_changed",
          payloadJson: {
            workoutId,
            weekIndex: workout.weekIndex,
            status: nextStatus,
          },
        });
      }

      return {
        ok: true as const,
        status: nextStatus,
        approveCount,
        vetoCount,
        quorum,
      };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
