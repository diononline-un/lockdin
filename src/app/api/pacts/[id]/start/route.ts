import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { activityEvents, pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { checkPactStartReadiness } from "@/lib/engine/contract";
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

      if (pact.creatorId !== user.id) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only the pact creator can start the pact.",
        };
      }

      if (pact.status !== "recruiting") {
        return {
          error: "INVALID_PACT_STATUS" as const,
          status: 409,
          message: `Cannot start pact in status "${pact.status}".`,
        };
      }

      const members = await tx
        .select()
        .from(pactMembers)
        .where(eq(pactMembers.pactId, id));

      const readiness = checkPactStartReadiness(pact, members);
      if (!readiness.ready) {
        return {
          error: "PACT_NOT_READY" as const,
          status: 400,
          message: readiness.blockers[0]?.message ?? "Pact start requirements are not met.",
          blockers: readiness.blockers,
        };
      }

      const [updatedPact] = await tx
        .update(pacts)
        .set({ status: "active", startedAt: now, updatedAt: now })
        .where(eq(pacts.id, id))
        .returning();

      await tx
        .update(pactMembers)
        .set({ status: "active" })
        .where(and(eq(pactMembers.pactId, id), eq(pactMembers.status, "signed")));

      await tx.insert(activityEvents).values({
        pactId: id,
        userId: user.id,
        eventType: "pact_started",
        payloadJson: { status: "active" },
      });

      return { ok: true as const, pact: updatedPact };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message, {
        ...("blockers" in result ? { blockers: result.blockers } : {}),
      });
    }

    return NextResponse.json({ ok: true, pact: result.pact });
  } catch (err) {
    return handleRouteError(err);
  }
}
