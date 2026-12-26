import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { loadPactWarRoom } from "@/lib/pact-loader";
import { handleRouteError, jsonError, parseJsonBody } from "../../_lib/http";

export const dynamic = "force-dynamic";

const patchPactSchema = z.object({
  teamLeaderboardConsent: z.boolean().optional(),
  teamLeaderboardOptIn: z.boolean().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const exists = await db
      .select({ id: pacts.id })
      .from(pacts)
      .where(eq(pacts.id, id))
      .limit(1);
    if (exists.length === 0) {
      return jsonError("NOT_FOUND", 404, "Pact not found.");
    }

    const warRoom = await loadPactWarRoom(id, user.id);
    if (!warRoom) {
      return jsonError("FORBIDDEN", 403, "You are not a member of this pact.");
    }

    return NextResponse.json(warRoom);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const body = await parseJsonBody(request, patchPactSchema);
    if (!body.ok) return body.response;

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
          error: "FORBIDDEN" as const,
          status: 403,
          message: "You are not an active member of this pact.",
        };
      }
      const viewerMember = memberRows[0];
      let nextOptIn = pact.teamLeaderboardOptIn;

      if (body.data.teamLeaderboardConsent !== undefined) {
        await tx
          .update(pactMembers)
          .set({ teamLeaderboardConsent: body.data.teamLeaderboardConsent })
          .where(eq(pactMembers.id, viewerMember.id));

        // Revoking any single member's consent immediately drops the team from public rankings ([M-04]).
        if (!body.data.teamLeaderboardConsent && nextOptIn) {
          nextOptIn = false;
          await tx
            .update(pacts)
            .set({ teamLeaderboardOptIn: false, updatedAt: new Date() })
            .where(eq(pacts.id, id));
        }
      }

      if (body.data.teamLeaderboardOptIn !== undefined) {
        if (pact.creatorId !== user.id) {
          return {
            error: "FORBIDDEN" as const,
            status: 403,
            message: "Only the pact creator can toggle team leaderboard visibility.",
          };
        }

        if (body.data.teamLeaderboardOptIn) {
          const allActive = await tx
            .select({
              userId: pactMembers.userId,
              consent: pactMembers.teamLeaderboardConsent,
            })
            .from(pactMembers)
            .where(and(eq(pactMembers.pactId, id), ne(pactMembers.status, "withdrawn")));

          const unanimous =
            allActive.length > 0 && allActive.every((m) => m.consent === true);
          if (!unanimous) {
            return {
              error: "UNANIMOUS_CONSENT_REQUIRED" as const,
              status: 400,
              message:
                "All non-withdrawn members must consent before enabling the public team leaderboard.",
            };
          }
        }

        nextOptIn = body.data.teamLeaderboardOptIn;
        await tx
          .update(pacts)
          .set({ teamLeaderboardOptIn: nextOptIn, updatedAt: new Date() })
          .where(eq(pacts.id, id));
      }

      return {
        ok: true as const,
        teamLeaderboardOptIn: nextOptIn,
        teamLeaderboardConsent:
          body.data.teamLeaderboardConsent ?? viewerMember.teamLeaderboardConsent,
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
