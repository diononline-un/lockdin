import { and, eq, lt, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { activityEvents, freezeRequests, pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getCurrentWeekIndex } from "@/lib/engine/evaluator";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError, parseJsonBody } from "../../../_lib/http";

const freezeSchema = z.object({
  type: z.enum(["vacation", "sick_vote", "medical_hold", "sick_credit", "flex"]),
  weekIndex: z.number().int().min(0),
  durationWeeks: z.number().int().min(1).max(12).default(1),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Freeze / Pause / FLEX request endpoint ([H-07], [H-03]):
 * - Atomic allowance counters prevent concurrent double-spending.
 * - Rejects retroactive freezes (`weekIndex < currentWeekIndex`).
 * - Masks `sick_credit` and `flex` as neutral `"PAUSE"` / `"FLEX"` entries for Art. 9 GDPR privacy.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const body = await parseJsonBody(request, freezeSchema);
    if (!body.ok) return body.response;

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.id, pactId))
        .limit(1);

      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Pact not found." };
      }
      const pact = pactRows[0];

      if (pact.status !== "active") {
        return {
          error: "PACT_NOT_ACTIVE" as const,
          status: 409,
          message: "Freezes can only be requested on active pacts.",
        };
      }

      const memberRows = await tx
        .select()
        .from(pactMembers)
        .where(and(eq(pactMembers.pactId, pactId), eq(pactMembers.userId, user.id)))
        .for("update")
        .limit(1);

      if (memberRows.length === 0 || memberRows[0].status !== "active") {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only active pact members can request freezes.",
        };
      }
      const member = memberRows[0];
      const rules = pact.rulesJson;

      // CRITICAL [H-07]: Reject retroactive freezes before current week.
      const currentWeekIndex = getCurrentWeekIndex(pact.startDate, now);
      if (body.data.weekIndex < currentWeekIndex) {
        return {
          error: "RETROACTIVE_FREEZE_FORBIDDEN" as const,
          status: 400,
          message: "Retroactive freeze requests for past weeks are forbidden.",
        };
      }

      if (body.data.weekIndex >= pact.durationWeeks) {
        return {
          error: "INVALID_WEEK_INDEX" as const,
          status: 400,
          message: "weekIndex is outside the pact duration.",
        };
      }

      const maxMedicalWeeks = Math.max(1, pact.durationWeeks - 1);
      const effectiveDuration =
        body.data.type === "medical_hold"
          ? Math.min(body.data.durationWeeks, maxMedicalWeeks)
          : 1;

      const existingFreezes = await tx
        .select()
        .from(freezeRequests)
        .where(
          and(
            eq(freezeRequests.pactId, pactId),
            eq(freezeRequests.userId, user.id),
            ne(freezeRequests.status, "rejected")
          )
        );

      const newStart = body.data.weekIndex;
      const newEnd = newStart + effectiveDuration;
      const overlaps = existingFreezes.some(
        (f) => f.weekIndex < newEnd && newStart < f.weekIndex + f.durationWeeks
      );
      if (overlaps) {
        return {
          error: "FREEZE_OVERLAP" as const,
          status: 409,
          message: "A freeze or pause already covers one or more of those weeks.",
        };
      }

      let storedStatus: "pending" | "approved" = "pending";
      let resolvedAt: Date | null = null;
      let storedReason: string | null = body.data.reason || null;

      if (body.data.type === "vacation") {
        const allowance = Math.max(0, rules.annualFreezeAllowance);
        const updated = await tx
          .update(pactMembers)
          .set({ freezesUsed: sql`${pactMembers.freezesUsed} + 1` })
          .where(and(eq(pactMembers.id, member.id), lt(pactMembers.freezesUsed, allowance)))
          .returning({ id: pactMembers.id });

        if (updated.length === 0) {
          return {
            error: "FREEZE_ALLOWANCE_EXHAUSTED" as const,
            status: 400,
            message: "Your vacation freeze allowance is exhausted.",
          };
        }
        storedStatus = "approved";
        resolvedAt = now;
      } else if (body.data.type === "sick_credit") {
        const updated = await tx
          .update(pactMembers)
          .set({ sickCreditsUsed: sql`${pactMembers.sickCreditsUsed} + 1` })
          .where(
            and(
              eq(pactMembers.id, member.id),
              lt(pactMembers.sickCreditsUsed, pactMembers.sickCreditsAllowance)
            )
          )
          .returning({ id: pactMembers.id });

        if (updated.length === 0) {
          return {
            error: "SICK_CREDITS_EXHAUSTED" as const,
            status: 400,
            message: "No sick credits remaining.",
          };
        }
        storedReason = "PAUSE";
        storedStatus = "approved";
        resolvedAt = now;
      } else if (body.data.type === "flex") {
        if (!user.cycleRecoveryOptIn || !rules.allowCycleRecoveryFlex) {
          return {
            error: "FLEX_NOT_ENABLED" as const,
            status: 403,
            message: "Cycle recovery flex requires both user opt-in and pact support.",
          };
        }
        const bucketStart = Math.floor(body.data.weekIndex / 4) * 4;
        const bucketEnd = bucketStart + 4;
        const usedInBucket = existingFreezes.filter(
          (f) => f.type === "flex" && f.weekIndex >= bucketStart && f.weekIndex < bucketEnd
        ).length;

        if (usedInBucket >= rules.monthlyFlexCredits) {
          return {
            error: "FLEX_QUOTA_EXHAUSTED" as const,
            status: 400,
            message: "Monthly FLEX quota is exhausted for this 4-week block.",
          };
        }
        storedReason = "FLEX";
        storedStatus = "approved";
        resolvedAt = now;
      } else if (body.data.type === "sick_vote" || body.data.type === "medical_hold") {
        if (!rules.allowSickVote) {
          return {
            error: "SICK_VOTE_DISABLED" as const,
            status: 400,
            message: "Peer sick votes and medical holds are disabled for this pact.",
          };
        }
        storedStatus = "pending";
      }

      const [freeze] = await tx
        .insert(freezeRequests)
        .values({
          pactId,
          userId: user.id,
          type: body.data.type,
          weekIndex: body.data.weekIndex,
          durationWeeks: effectiveDuration,
          reason: storedReason,
          status: storedStatus,
          resolvedAt,
        })
        .returning();

      // Neutral activity event protects Art. 9 GDPR health/cycle privacy ([H-03]).
      await tx.insert(activityEvents).values({
        pactId,
        userId: user.id,
        eventType: "pause_updated",
        payloadJson: {
          weekIndex: body.data.weekIndex,
          status: storedStatus,
          message:
            body.data.type === "flex" || body.data.type === "sick_credit"
              ? "PAUSE / FLEX"
              : undefined,
        },
      });

      return { ok: true as const, freeze };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    return NextResponse.json({ ok: true, freeze: result.freeze }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
