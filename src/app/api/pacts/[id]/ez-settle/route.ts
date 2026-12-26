import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { activityEvents, ezSettlements, pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import { handleRouteError, jsonError, parseJsonBody } from "../../../_lib/http";

const createSettlementSchema = z.object({
  fromUserId: z.string().uuid().optional(),
  toUserId: z.string().uuid(),
  amountCents: z.number().int().min(1).max(100_000_000),
});

const respondSettlementSchema = z.object({
  settlementId: z.string().uuid(),
  action: z.enum(["confirm", "decline"]),
  declineReason: z.string().trim().max(500).optional(),
});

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

    const body = await parseJsonBody(request, createSettlementSchema);
    if (!body.ok) return body.response;

    const fromUserId = body.data.fromUserId ?? user.id;
    const toUserId = body.data.toUserId;

    // CRITICAL [M-01]: Forbid self-settlements.
    if (fromUserId === toUserId) {
      return jsonError(
        "SELF_SETTLEMENT_FORBIDDEN",
        400,
        "fromUserId and toUserId cannot be the same user."
      );
    }

    if (fromUserId !== user.id) {
      return jsonError(
        "FORBIDDEN",
        403,
        "You can only initiate EZ settlements sent from your own account."
      );
    }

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

      if (pact.stakeMode !== "ez_mode") {
        return {
          error: "NOT_EZ_MODE" as const,
          status: 400,
          message: "Peer EZ settlements are only available in EZ-Mode pacts.",
        };
      }

      const members = await tx
        .select({ userId: pactMembers.userId })
        .from(pactMembers)
        .where(eq(pactMembers.pactId, pactId));
      const memberSet = new Set(members.map((m) => m.userId));

      if (!memberSet.has(fromUserId) || !memberSet.has(toUserId)) {
        return {
          error: "NOT_PACT_MEMBER" as const,
          status: 400,
          message: "Both sender and recipient must be members of this pact.",
        };
      }

      const [settlement] = await tx
        .insert(ezSettlements)
        .values({
          pactId,
          fromUserId,
          toUserId,
          amountCents: body.data.amountCents,
          currency: pact.currency,
          status: "pending_confirmation",
        })
        .returning();

      await tx.insert(activityEvents).values({
        pactId,
        userId: user.id,
        eventType: "ez_settlement_created",
        payloadJson: {
          amountCents: body.data.amountCents,
          currency: pact.currency,
          status: "pending_confirmation",
        },
      });

      return { ok: true as const, settlement };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    return NextResponse.json({ ok: true, settlement: result.settlement }, { status: 201 });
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
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const body = await parseJsonBody(request, respondSettlementSchema);
    if (!body.ok) return body.response;

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ezSettlements)
        .where(
          and(
            eq(ezSettlements.id, body.data.settlementId),
            eq(ezSettlements.pactId, pactId)
          )
        )
        .for("update")
        .limit(1);

      if (rows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Settlement not found." };
      }
      const settlement = rows[0];

      if (settlement.toUserId !== user.id) {
        return {
          error: "FORBIDDEN" as const,
          status: 403,
          message: "Only the settlement recipient can confirm or decline it.",
        };
      }

      if (settlement.status !== "pending_confirmation") {
        return {
          error: "ALREADY_RESOLVED" as const,
          status: 409,
          message: `Settlement is already ${settlement.status}.`,
        };
      }

      if (body.data.action === "confirm") {
        const [updated] = await tx
          .update(ezSettlements)
          .set({
            status: "confirmed",
            confirmedAt: now,
            declineReason: null,
          })
          .where(eq(ezSettlements.id, settlement.id))
          .returning();

        await tx.insert(activityEvents).values({
          pactId,
          userId: user.id,
          eventType: "ez_settlement_confirmed",
          payloadJson: {
            amountCents: settlement.amountCents,
            currency: settlement.currency,
            status: "confirmed",
          },
        });

        return { ok: true as const, settlement: updated };
      }

      // CRITICAL [H-03]: Store declineReason strictly on ez_settlements; NEVER leak to activityEvents.
      const [updated] = await tx
        .update(ezSettlements)
        .set({
          status: "declined",
          declineReason: body.data.declineReason || null,
        })
        .where(eq(ezSettlements.id, settlement.id))
        .returning();

      await tx.insert(activityEvents).values({
        pactId,
        userId: user.id,
        eventType: "ez_settlement_declined",
        payloadJson: {
          amountCents: settlement.amountCents,
          currency: settlement.currency,
          status: "declined",
        },
      });

      return { ok: true as const, settlement: updated };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    return NextResponse.json({ ok: true, settlement: result.settlement });
  } catch (err) {
    return handleRouteError(err);
  }
}
