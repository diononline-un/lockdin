import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  activityEvents,
  freezeRequests,
  freezeVotes,
  pactMembers,
  pacts,
  weeklyEvaluations,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError, parseJsonBody } from "../../../_lib/http";

const freezeVoteSchema = z.object({
  vote: z.enum(["approve", "reject"]),
});

/**
 * Peer freeze/medical-hold vote route ([H-07]):
 * - Row-level `FOR UPDATE` lock prevents concurrent resolution races.
 * - Rejects voting after resolution (`FREEZE_ALREADY_RESOLVED`).
 * - 66% quorum for `medical_hold`; `sickVoteThresholdPct` quorum for `sick_vote`.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id: freezeId } = await context.params;
    if (!isValidUuid(freezeId)) {
      return jsonError("INVALID_ID", 400, "Invalid freeze request ID.");
    }

    const body = await parseJsonBody(request, freezeVoteSchema);
    if (!body.ok) return body.response;

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const freezeRows = await tx
        .select()
        .from(freezeRequests)
        .where(eq(freezeRequests.id, freezeId))
        .for("update")
        .limit(1);

      if (freezeRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Freeze request not found." };
      }
      const freeze = freezeRows[0];

      if (freeze.status !== "pending") {
        return {
          error: "FREEZE_ALREADY_RESOLVED" as const,
          status: 409,
          message: `This freeze request has already been ${freeze.status}.`,
        };
      }

      if (freeze.userId === user.id) {
        return {
          error: "SELF_VOTE_FORBIDDEN" as const,
          status: 403,
          message: "You cannot vote on your own freeze request.",
        };
      }

      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.id, freeze.pactId))
        .limit(1);
      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Pact not found." };
      }
      const pact = pactRows[0];

      const activeMembers = await tx
        .select({ userId: pactMembers.userId })
        .from(pactMembers)
        .where(and(eq(pactMembers.pactId, pact.id), eq(pactMembers.status, "active")));

      if (!activeMembers.some((m) => m.userId === user.id)) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only active pact members can vote on freeze requests.",
        };
      }

      const existingEval = await tx
        .select({ id: weeklyEvaluations.id })
        .from(weeklyEvaluations)
        .where(
          and(
            eq(weeklyEvaluations.pactId, freeze.pactId),
            eq(weeklyEvaluations.userId, freeze.userId),
            eq(weeklyEvaluations.weekIndex, freeze.weekIndex)
          )
        )
        .limit(1);

      if (existingEval.length > 0) {
        return {
          error: "WEEK_ALREADY_FINALIZED" as const,
          status: 409,
          message: "Voting is closed because this week has already been finalized.",
        };
      }

      await tx
        .insert(freezeVotes)
        .values({
          freezeRequestId: freezeId,
          voterId: user.id,
          vote: body.data.vote,
        })
        .onConflictDoUpdate({
          target: [freezeVotes.freezeRequestId, freezeVotes.voterId],
          set: { vote: body.data.vote, createdAt: now },
        });

      const eligibleVoterIds = new Set(
        activeMembers.filter((m) => m.userId !== freeze.userId).map((m) => m.userId)
      );
      const otherActiveCount = eligibleVoterIds.size;

      const allVotes = await tx
        .select()
        .from(freezeVotes)
        .where(eq(freezeVotes.freezeRequestId, freezeId));

      let approveCount = 0;
      let rejectCount = 0;
      for (const v of allVotes) {
        if (!eligibleVoterIds.has(v.voterId)) continue;
        if (v.vote === "approve") approveCount++;
        if (v.vote === "reject") rejectCount++;
      }

      const requiredPct =
        freeze.type === "medical_hold" ? 66 : pact.rulesJson.sickVoteThresholdPct;
      const quorum = Math.max(1, Math.ceil((otherActiveCount * requiredPct) / 100));

      let nextStatus: "pending" | "approved" | "rejected" = "pending";
      if (approveCount >= quorum) {
        nextStatus = "approved";
      } else if (rejectCount > otherActiveCount - quorum) {
        nextStatus = "rejected";
      }

      if (nextStatus !== "pending") {
        await tx
          .update(freezeRequests)
          .set({ status: nextStatus, resolvedAt: now })
          .where(eq(freezeRequests.id, freezeId));

        await tx.insert(activityEvents).values({
          pactId: pact.id,
          userId: freeze.userId,
          eventType: "pause_updated",
          payloadJson: {
            weekIndex: freeze.weekIndex,
            status: nextStatus,
          },
        });
      }

      return {
        ok: true as const,
        status: nextStatus,
        approveCount,
        rejectCount,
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
