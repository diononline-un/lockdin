import { and, desc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { activityEvents, orderConfirmations, pactMembers, pacts } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { ALLOWED_CURRENCIES, EZ_CURRENCIES, getConfig } from "@/lib/config";
import { generateInviteCode } from "@/lib/crypto";
import { sendContractConfirmationEmail } from "@/lib/email";
import { assertValidStartDate, computeRulesHash } from "@/lib/engine/contract";
import { assertLimAllowedForPact } from "@/lib/engine/lim-billing";
import {
  computeSickCreditsAllowance,
  getPresetById,
  isApprovedPaidCtaLabel,
  pactRulesSchema,
  payoutRuleSchema,
  presetIdSchema,
  stakeModeSchema,
  stampServerPactRules,
} from "@/lib/presets";
import {
  getRequestMeta,
  handleRouteError,
  isPgUniqueViolation,
  jsonError,
  parseJsonBody,
} from "../_lib/http";

export const dynamic = "force-dynamic";

const createPactSchema = z.object({
  title: z.string().trim().min(2).max(120),
  presetId: presetIdSchema.default("standard_pact"),
  stakeMode: stakeModeSchema.default("ez_mode"),
  payoutRule: payoutRuleSchema.optional(),
  durationWeeks: z.number().int().min(1).max(104).optional(),
  workoutsPerWeek: z.number().int().min(1).max(7).optional(),
  penaltyCents: z.number().int().min(0).max(100_000).optional(),
  currency: z.string().trim().toUpperCase().length(3).default("EUR"),
  startDate: z.string().trim().min(10).max(10),
  rules: z.unknown().optional(),
  orderConfirmation: z
    .object({
      ctaLabel: z.string().trim().min(1).max(200),
      withdrawalConsentChecked: z.boolean(),
    })
    .optional(),
});

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();

    const rows = await db
      .select({
        pact: pacts,
        member: pactMembers,
      })
      .from(pactMembers)
      .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
      .where(eq(pactMembers.userId, user.id))
      .orderBy(desc(pacts.createdAt));

    if (rows.length === 0) {
      return NextResponse.json({ pacts: [] });
    }

    const pactIds = rows.map((r) => r.pact.id);
    const allMembers = await db
      .select({
        pactId: pactMembers.pactId,
        status: pactMembers.status,
      })
      .from(pactMembers)
      .where(inArray(pactMembers.pactId, pactIds));

    const countByPact = new Map<string, number>();
    for (const m of allMembers) {
      if (m.status !== "withdrawn") {
        countByPact.set(m.pactId, (countByPact.get(m.pactId) ?? 0) + 1);
      }
    }

    return NextResponse.json({
      pacts: rows.map(({ pact, member }) => ({
        id: pact.id,
        creatorId: pact.creatorId,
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
        inviteCode: pact.inviteCode,
        rulesHash: pact.rulesHash,
        memberCount: countByPact.get(pact.id) ?? 1,
        viewerRole: member.role,
        viewerStatus: member.status,
        viewerTargetWorkoutsPerWeek: member.targetWorkoutsPerWeek,
        createdAt: pact.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const body = await parseJsonBody(request, createPactSchema);
    if (!body.ok) return body.response;

    const data = body.data;
    const preset = getPresetById(data.presetId);
    const durationWeeks = data.durationWeeks ?? preset.defaults.durationWeeks;
    const workoutsPerWeek = data.workoutsPerWeek ?? preset.defaults.workoutsPerWeek;
    const penaltyCents = data.penaltyCents ?? preset.defaults.penaltyCents;
    const payoutRule = data.payoutRule ?? preset.defaults.payoutRule;

    // CRITICAL [K-01]: Forbid backdated startDate.
    const startCheck = assertValidStartDate(data.startDate, user.timezone);
    if (!startCheck.ok) {
      return jsonError(startCheck.code, 400, startCheck.error);
    }

    // CRITICAL [K-02]: Enforce ENABLE_LIM_P2P_POTS regulatory gate & supported payout rules.
    const limCheck = assertLimAllowedForPact(data.stakeMode, payoutRule);
    if (!limCheck.ok) {
      return jsonError(
        limCheck.code,
        limCheck.code === "LIM_DISABLED" ? 403 : 400,
        limCheck.error
      );
    }

    // CRITICAL [M-02]: Restrict currency strictly to non-zero-decimal allowlists.
    const allowedCurrencies: readonly string[] =
      data.stakeMode === "locked_in_mode" ? ALLOWED_CURRENCIES : EZ_CURRENCIES;
    if (!allowedCurrencies.includes(data.currency)) {
      return jsonError(
        "INVALID_CURRENCY",
        400,
        `Currency ${data.currency} is not allowed for ${data.stakeMode}. Allowed: ${allowedCurrencies.join(", ")}.`
      );
    }

    // Parse & validate rules merged over preset defaults.
    const mergedRawRules =
      data.rules && typeof data.rules === "object"
        ? { ...preset.defaults.rules, ...(data.rules as Record<string, unknown>) }
        : preset.defaults.rules;
    const rulesParsed = pactRulesSchema.safeParse(mergedRawRules);
    if (!rulesParsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        400,
        rulesParsed.error.issues[0]?.message ?? "Invalid pact rules."
      );
    }

    // CRITICAL [H-01]: Stamp server-only platformFeePct & dropOffFeeCents = 0.
    const rulesJson = stampServerPactRules(rulesParsed.data);

    if (
      workoutsPerWeek < rulesJson.minWorkoutsPerWeek ||
      workoutsPerWeek > rulesJson.maxWorkoutsPerWeek
    ) {
      return jsonError(
        "TARGET_OUT_OF_RANGE",
        400,
        `workoutsPerWeek must be between ${rulesJson.minWorkoutsPerWeek} and ${rulesJson.maxWorkoutsPerWeek}.`
      );
    }

    // Enforce § 312j BGB order confirmation & § 356 Abs. 4 withdrawal consent for LIM pacts.
    if (data.stakeMode === "locked_in_mode") {
      if (
        !data.orderConfirmation?.ctaLabel ||
        data.orderConfirmation.withdrawalConsentChecked !== true
      ) {
        return jsonError(
          "ORDER_CONFIRMATION_REQUIRED",
          400,
          "Explicit § 312j order confirmation and § 356 Abs. 4 withdrawal consent are required for Locked-In Mode pacts."
        );
      }
      if (!isApprovedPaidCtaLabel(data.orderConfirmation.ctaLabel)) {
        return jsonError(
          "INVALID_PAID_CTA_LABEL",
          400,
          "Payment CTA label is not in the approved § 312j BGB allowlist."
        );
      }
    }

    const rulesHash = computeRulesHash({
      title: data.title,
      stakeMode: data.stakeMode,
      payoutRule,
      durationWeeks,
      workoutsPerWeek,
      penaltyCents,
      currency: data.currency,
      startDate: data.startDate,
      rulesJson,
    });

    const now = new Date();
    const hasActiveGroupPass =
      user.seasonPassTier === "group" &&
      user.seasonPassExpiresAt !== null &&
      user.seasonPassExpiresAt.getTime() > now.getTime();
    const fundedByGroupPassOwnerId = hasActiveGroupPass ? user.id : null;

    const sickCreditsAllowance = computeSickCreditsAllowance(
      workoutsPerWeek,
      rulesJson.sickDaysPerYear,
      durationWeeks
    );

    const cfg = getConfig();
    let createdPact: typeof pacts.$inferSelect | null = null;
    let createdMember: typeof pactMembers.$inferSelect | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const inviteCode = generateInviteCode(8);
      try {
        const result = await db.transaction(async (tx) => {
          const [pact] = await tx
            .insert(pacts)
            .values({
              creatorId: user.id,
              title: data.title,
              presetId: data.presetId,
              stakeMode: data.stakeMode,
              payoutRule,
              status: "recruiting",
              durationWeeks,
              workoutsPerWeek,
              penaltyCents,
              currency: data.currency,
              startDate: data.startDate,
              rulesJson,
              rulesHash,
              inviteCode,
              fundedByGroupPassOwnerId,
              teamLeaderboardOptIn: false,
            })
            .returning();

          const [member] = await tx
            .insert(pactMembers)
            .values({
              pactId: pact.id,
              userId: user.id,
              role: "creator",
              status: "signed",
              targetWorkoutsPerWeek: workoutsPerWeek,
              signedRulesHash: rulesHash,
              signedAt: now,
              limPaymentReady: Boolean(user.stripeDefaultPaymentMethodId),
              sickCreditsAllowance,
              teamLeaderboardConsent: false,
              joinedAt: now,
            })
            .returning();

          if (data.stakeMode === "locked_in_mode" && data.orderConfirmation) {
            await tx.insert(orderConfirmations).values({
              userId: user.id,
              orderType: "lim_pact_create",
              pactId: pact.id,
              grossPriceCents: 0,
              feePct: cfg.platformLimFeePct,
              monthlyCapCents: rulesJson.maxMonthlyPenaltyCents,
              currency: data.currency,
              ctaLabel: data.orderConfirmation.ctaLabel,
              withdrawalConsentChecked: data.orderConfirmation.withdrawalConsentChecked,
              rulesHash,
              ipHash: meta.ipHash,
            });
          }

          await tx.insert(activityEvents).values({
            pactId: pact.id,
            userId: user.id,
            eventType: "pact_created",
            payloadJson: {
              status: "recruiting",
              currency: data.currency,
            },
          });

          return { pact, member };
        });

        createdPact = result.pact;
        createdMember = result.member;
        break;
      } catch (err) {
        if (isPgUniqueViolation(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    if (!createdPact || !createdMember) {
      return jsonError("INVITE_CODE_GENERATION_FAILED", 500, "Could not allocate unique invite code.");
    }

    // § 312f Abs. 2 BGB durable-medium contract confirmation email.
    await sendContractConfirmationEmail({
      userId: user.id,
      toEmail: user.email,
      locale: user.locale,
      pactTitle: createdPact.title,
      stakeMode: createdPact.stakeMode,
      penaltyCents: createdPact.penaltyCents,
      monthlyCapCents: createdPact.rulesJson.maxMonthlyPenaltyCents,
      currency: createdPact.currency,
      platformFeePct: createdPact.rulesJson.platformFeePct,
      rulesHash: createdPact.rulesHash,
      durationWeeks: createdPact.durationWeeks,
      workoutsPerWeek: createdPact.workoutsPerWeek,
      startDate: createdPact.startDate,
    });

    return NextResponse.json(
      {
        pact: createdPact,
        member: createdMember,
        inviteCode: createdPact.inviteCode,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
