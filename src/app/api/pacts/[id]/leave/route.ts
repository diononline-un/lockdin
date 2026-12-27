import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { activityEvents, commitmentPasses, pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError } from "../../../_lib/http";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.id, id))
        .for("update")
        .limit(1);

      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Pact not found." };
      }
      const pact = pactRows[0];

      const memberRows = await tx
        .select()
        .from(pactMembers)
        .where(and(eq(pactMembers.pactId, id), eq(pactMembers.userId, user.id)))
        .limit(1);

      if (memberRows.length === 0 || memberRows[0].status === "withdrawn") {
        return {
          error: "NOT_MEMBER" as const,
          status: 404,
          message: "You are not an active member of this pact.",
        };
      }
      const member = memberRows[0];

      const [linkedPass] = await tx
        .select({ id: commitmentPasses.id })
        .from(commitmentPasses)
        .where(
          and(
            eq(commitmentPasses.pactId, id),
            eq(commitmentPasses.status, "active")
          )
        )
        .limit(1);

      if (linkedPass) {
        return {
          error: "USE_CANCEL_ENDPOINT_FOR_COMMITMENT_PASS" as const,
          status: 400,
          message:
            "Commitment Cashback Pass pacts cannot be left directly. Use /cancel (§ 312k BGB) so earned cashback remains claimable.",
        };
      }

      if (pact.status === "recruiting") {
        await tx
          .update(pactMembers)
          .set({ status: "withdrawn", teamLeaderboardConsent: false })
          .where(eq(pactMembers.id, member.id));

        if (pact.creatorId === user.id) {
          const remaining = await tx
            .select({ id: pactMembers.id })
            .from(pactMembers)
            .where(
              and(
                eq(pactMembers.pactId, id),
                ne(pactMembers.userId, user.id),
                eq(pactMembers.status, "signed")
              )
            )
            .limit(1);

          if (remaining.length === 0) {
            await tx
              .update(pacts)
              .set({ status: "cancelled", teamLeaderboardOptIn: false, updatedAt: now })
              .where(eq(pacts.id, id));
          }
        }

        await tx.insert(activityEvents).values({
          pactId: id,
          userId: user.id,
          eventType: "member_withdrawn",
          payloadJson: { status: "withdrawn" },
        });

        return { ok: true as const, status: "withdrawn" };
      }

      if (pact.stakeMode === "ez_mode" && pact.status === "active") {
        await tx
          .update(pactMembers)
          .set({ status: "withdrawn", teamLeaderboardConsent: false })
          .where(eq(pactMembers.id, member.id));

        await tx.insert(activityEvents).values({
          pactId: id,
          userId: user.id,
          eventType: "member_withdrawn",
          payloadJson: { status: "withdrawn" },
        });

        return { ok: true as const, status: "withdrawn" };
      }

      return {
        error: "CANNOT_LEAVE_ACTIVE_LIM" as const,
        status: 400,
        message:
          "Active Locked-In Mode pacts cannot be abandoned directly. Use /cancel (§ 312k BGB) or delete your account for free.",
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
