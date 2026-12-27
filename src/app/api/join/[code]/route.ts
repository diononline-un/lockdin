import { and, count, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  activityEvents,
  groupPassGuests,
  orderConfirmations,
  pactMembers,
  pacts,
  users,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { sendContractConfirmationEmail } from "@/lib/email";
import { assertLimAllowedForPact } from "@/lib/engine/lim-billing";
import {
  computeSickCreditsAllowance,
  isApprovedPaidCtaLabel,
  normalizeInviteCode,
} from "@/lib/presets";
import {
  getRequestMeta,
  GROUP_PASS_MAX_GUESTS,
  handleRouteError,
  jsonError,
  parseJsonBody,
} from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const joinPactSchema = z.object({
  targetWorkoutsPerWeek: z.number().int().min(1).max(7).optional(),
  acceptedRulesHash: z.string().trim().min(1).max(128).optional(),
  orderConfirmation: z
    .object({
      ctaLabel: z.string().trim().min(1).max(200),
      withdrawalConsentChecked: z.boolean(),
    })
    .optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  try {
    const { code } = await context.params;
    const cleanCode = normalizeInviteCode(code);
    if (!cleanCode || cleanCode.length > 32) {
      return jsonError("INVALID_CODE", 400, "Invalid invite code.");
    }

    const pactRows = await db
      .select()
      .from(pacts)
      .where(eq(pacts.inviteCode, cleanCode))
      .limit(1);

    if (pactRows.length === 0) {
      return jsonError("NOT_FOUND", 404, "Invite code not found.");
    }
    const pact = pactRows[0];

    const [memberCountRow] = await db
      .select({ total: count() })
      .from(pactMembers)
      .where(and(eq(pactMembers.pactId, pact.id), ne(pactMembers.status, "withdrawn")));

    // Public preview: strictly no member emails, names, or health metadata.
    return NextResponse.json({
      pact: {
        id: pact.id,
        title: pact.title,
        presetId: pact.presetId,
        stakeMode: pact.stakeMode,
        payoutRule: pact.payoutRule,
        status: pact.status,
        durationWeeks: pact.durationWeeks,
        workoutsPerWeek: pact.workoutsPerWeek,
        penaltyCents: pact.penaltyCents,
        currency: pact.currency,
        startDate: pact.startDate,
        rulesJson: pact.rulesJson,
        rulesHash: pact.rulesHash,
        inviteCode: pact.inviteCode,
        memberCount: Number(memberCountRow?.total ?? 0),
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const { code } = await context.params;
    const cleanCode = normalizeInviteCode(code);
    if (!cleanCode || cleanCode.length > 32) {
      return jsonError("INVALID_CODE", 400, "Invalid invite code.");
    }

    const body = await parseJsonBody(request, joinPactSchema);
    if (!body.ok) return body.response;

    const now = new Date();
    const cfg = getConfig();

    const result = await db.transaction(async (tx) => {
      const pactRows = await tx
        .select()
        .from(pacts)
        .where(eq(pacts.inviteCode, cleanCode))
        .for("update")
        .limit(1);

      if (pactRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Invite code not found." };
      }
      const pact = pactRows[0];

      if (pact.status !== "recruiting") {
        return {
          error: "PACT_NOT_RECRUITING" as const,
          status: 409,
          message: "This pact is no longer accepting new members.",
        };
      }

      const limCheck = assertLimAllowedForPact(pact.stakeMode, pact.payoutRule);
      if (!limCheck.ok) {
        return {
          error: limCheck.code,
          status: limCheck.code === "LIM_DISABLED" ? 403 : 400,
          message: limCheck.error,
        };
      }

      if (pact.stakeMode === "locked_in_mode" && !body.data.acceptedRulesHash) {
        return {
          error: "RULES_HASH_REQUIRED" as const,
          status: 400,
          message: "Accepted rulesHash is required to sign a Locked-In Mode pact.",
        };
      }

      if (
        body.data.acceptedRulesHash &&
        body.data.acceptedRulesHash !== pact.rulesHash
      ) {
        return {
          error: "RULES_HASH_MISMATCH" as const,
          status: 409,
          message: "Contract rules hash does not match the pact.",
        };
      }

      const targetWorkoutsPerWeek = body.data.targetWorkoutsPerWeek ?? pact.workoutsPerWeek;
      if (!pact.rulesJson.allowIndividualTargets && targetWorkoutsPerWeek !== pact.workoutsPerWeek) {
        return {
          error: "INDIVIDUAL_TARGETS_DISABLED" as const,
          status: 400,
          message: `This pact requires exactly ${pact.workoutsPerWeek} workouts per week.`,
        };
      }
      if (
        targetWorkoutsPerWeek < pact.rulesJson.minWorkoutsPerWeek ||
        targetWorkoutsPerWeek > pact.rulesJson.maxWorkoutsPerWeek
      ) {
        return {
          error: "TARGET_OUT_OF_RANGE" as const,
          status: 400,
          message: `targetWorkoutsPerWeek must be between ${pact.rulesJson.minWorkoutsPerWeek} and ${pact.rulesJson.maxWorkoutsPerWeek}.`,
        };
      }

      if (pact.stakeMode === "locked_in_mode") {
        if (
          !body.data.orderConfirmation?.ctaLabel ||
          body.data.orderConfirmation.withdrawalConsentChecked !== true
        ) {
          return {
            error: "ORDER_CONFIRMATION_REQUIRED" as const,
            status: 400,
            message:
              "Explicit § 312j order confirmation and § 356 Abs. 4 withdrawal consent are required to join a Locked-In Mode pact.",
          };
        }
        if (!isApprovedPaidCtaLabel(body.data.orderConfirmation.ctaLabel)) {
          return {
            error: "INVALID_PAID_CTA_LABEL" as const,
            status: 400,
            message: "Payment CTA label is not in the approved § 312j BGB allowlist.",
          };
        }
      }

      const existingRows = await tx
        .select()
        .from(pactMembers)
        .where(and(eq(pactMembers.pactId, pact.id), eq(pactMembers.userId, user.id)))
        .limit(1);

      if (existingRows.length > 0 && existingRows[0].status !== "withdrawn") {
        return {
          error: "ALREADY_MEMBER" as const,
          status: 409,
          message: "You are already a member of this pact.",
        };
      }

      // CRITICAL [H-08]: Enforce Group Pass max 8 unique guests atomically with FOR UPDATE on pass owner.
      if (
        pact.fundedByGroupPassOwnerId &&
        pact.fundedByGroupPassOwnerId !== user.id
      ) {
        const ownerRows = await tx
          .select()
          .from(users)
          .where(eq(users.id, pact.fundedByGroupPassOwnerId))
          .for("update")
          .limit(1);

        const owner = ownerRows[0];
        if (
          !owner ||
          owner.seasonPassTier !== "group" ||
          !owner.seasonPassExpiresAt ||
          owner.seasonPassExpiresAt.getTime() <= now.getTime()
        ) {
          return {
            error: "GROUP_PASS_INVALID" as const,
            status: 403,
            message: "The sponsoring Group Season Pass is no longer active.",
          };
        }

        const passExternalId = owner.seasonPassExternalId ?? "group_pass_active";
        const existingGuest = await tx
          .select({ id: groupPassGuests.id })
          .from(groupPassGuests)
          .where(
            and(
              eq(groupPassGuests.passOwnerId, owner.id),
              eq(groupPassGuests.passExternalId, passExternalId),
              eq(groupPassGuests.guestUserId, user.id)
            )
          )
          .limit(1);

        if (existingGuest.length === 0) {
          const [guestCountRow] = await tx
            .select({ total: count() })
            .from(groupPassGuests)
            .where(
              and(
                eq(groupPassGuests.passOwnerId, owner.id),
                eq(groupPassGuests.passExternalId, passExternalId)
              )
            );

          if (Number(guestCountRow?.total ?? 0) >= GROUP_PASS_MAX_GUESTS) {
            return {
              error: "GROUP_PASS_GUEST_LIMIT_REACHED" as const,
              status: 403,
              message: `This Group Season Pass has reached its maximum of ${GROUP_PASS_MAX_GUESTS} unique guests.`,
            };
          }

          await tx
            .insert(groupPassGuests)
            .values({
              passOwnerId: owner.id,
              passExternalId,
              guestUserId: user.id,
              firstPactId: pact.id,
            })
            .onConflictDoNothing();
        }
      }

      const sickCreditsAllowance = computeSickCreditsAllowance(
        targetWorkoutsPerWeek,
        pact.rulesJson.sickDaysPerYear,
        pact.durationWeeks
      );

      let member: typeof pactMembers.$inferSelect;
      if (existingRows.length > 0) {
        const [rejoined] = await tx
          .update(pactMembers)
          .set({
            status: "signed",
            targetWorkoutsPerWeek,
            signedRulesHash: pact.rulesHash,
            signedAt: now,
            limPaymentReady: Boolean(user.stripeDefaultPaymentMethodId),
            sickCreditsAllowance,
            teamLeaderboardConsent: false,
            joinedAt: now,
          })
          .where(eq(pactMembers.id, existingRows[0].id))
          .returning();
        member = rejoined;
      } else {
        const [inserted] = await tx
          .insert(pactMembers)
          .values({
            pactId: pact.id,
            userId: user.id,
            role: "member",
            status: "signed",
            targetWorkoutsPerWeek,
            signedRulesHash: pact.rulesHash,
            signedAt: now,
            limPaymentReady: Boolean(user.stripeDefaultPaymentMethodId),
            sickCreditsAllowance,
            teamLeaderboardConsent: false,
            joinedAt: now,
          })
          .returning();
        member = inserted;
      }

      if (pact.stakeMode === "locked_in_mode" && body.data.orderConfirmation) {
        await tx.insert(orderConfirmations).values({
          userId: user.id,
          orderType: "lim_pact_join",
          pactId: pact.id,
          grossPriceCents: 0,
          feePct: cfg.platformLimFeePct,
          monthlyCapCents: pact.rulesJson.maxMonthlyPenaltyCents,
          currency: pact.currency,
          ctaLabel: body.data.orderConfirmation.ctaLabel,
          withdrawalConsentChecked: body.data.orderConfirmation.withdrawalConsentChecked,
          rulesHash: pact.rulesHash,
          ipHash: meta.ipHash,
        });
      }

      await tx.insert(activityEvents).values({
        pactId: pact.id,
        userId: user.id,
        eventType: "member_joined",
        payloadJson: { status: "signed" },
      });

      return { ok: true as const, pact, member };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    await sendContractConfirmationEmail({
      userId: user.id,
      toEmail: user.email,
      locale: user.locale,
      pactTitle: result.pact.title,
      stakeMode: result.pact.stakeMode,
      penaltyCents: result.pact.penaltyCents,
      monthlyCapCents: result.pact.rulesJson.maxMonthlyPenaltyCents,
      currency: result.pact.currency,
      platformFeePct: result.pact.rulesJson.platformFeePct,
      rulesHash: result.pact.rulesHash,
      durationWeeks: result.pact.durationWeeks,
      workoutsPerWeek: result.member.targetWorkoutsPerWeek,
      startDate: result.pact.startDate,
    });

    return NextResponse.json(
      { ok: true, pactId: result.pact.id, member: result.member },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
