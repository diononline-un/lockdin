import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { referralCodes, referralCommissions } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { generateReferralCode } from "@/lib/crypto";
import {
  getSafeAppBaseUrl,
  handleRouteError,
  isPgUniqueViolation,
} from "../_lib/http";

export const dynamic = "force-dynamic";

async function ensureUserReferralCode(userId: string): Promise<string> {
  const existing = await db
    .select()
    .from(referralCodes)
    .where(eq(referralCodes.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return existing[0].code;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateReferralCode(8);
    try {
      const [inserted] = await db
        .insert(referralCodes)
        .values({ userId, code: candidate, isActive: true })
        .onConflictDoNothing({ target: referralCodes.userId })
        .returning({ code: referralCodes.code });

      if (inserted) return inserted.code;

      const refetch = await db
        .select({ code: referralCodes.code })
        .from(referralCodes)
        .where(eq(referralCodes.userId, userId))
        .limit(1);
      if (refetch.length > 0) return refetch[0].code;
    } catch (err) {
      if (isPgUniqueViolation(err) && attempt < 4) continue;
      throw err;
    }
  }

  throw new Error("Could not allocate unique referral code.");
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const code = await ensureUserReferralCode(user.id);
    const baseUrl = getSafeAppBaseUrl(request);

    const rows = await db
      .select({
        id: referralCommissions.id,
        grossAmountCents: referralCommissions.grossAmountCents,
        netBasisCents: referralCommissions.netBasisCents,
        commissionCents: referralCommissions.commissionCents,
        status: referralCommissions.status,
        holdUntilAt: referralCommissions.holdUntilAt,
        paidAt: referralCommissions.paidAt,
        refundedAt: referralCommissions.refundedAt,
        createdAt: referralCommissions.createdAt,
      })
      .from(referralCommissions)
      .where(eq(referralCommissions.referrerUserId, user.id))
      .orderBy(desc(referralCommissions.createdAt));

    const totals = {
      heldCents: 0,
      payableCents: 0,
      paidCents: 0,
      refundedCents: 0,
      totalEarningsCents: 0,
    };

    for (const r of rows) {
      if (r.status === "held") {
        totals.heldCents += r.commissionCents;
        totals.totalEarningsCents += r.commissionCents;
      } else if (r.status === "payable") {
        totals.payableCents += r.commissionCents;
        totals.totalEarningsCents += r.commissionCents;
      } else if (r.status === "paid") {
        totals.paidCents += r.commissionCents;
        totals.totalEarningsCents += r.commissionCents;
      } else if (r.status === "refunded") {
        totals.refundedCents += r.commissionCents;
      }
    }

    return NextResponse.json({
      code,
      shareUrl: `${baseUrl}/register?ref=${encodeURIComponent(code)}`,
      uwgDisclosureRequired: true,
      totals,
      commissions: rows.map((r) => ({
        ...r,
        holdUntilAt: r.holdUntilAt.toISOString(),
        paidAt: r.paidAt ? r.paidAt.toISOString() : null,
        refundedAt: r.refundedAt ? r.refundedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const baseUrl = getSafeAppBaseUrl(request);

    const existing = await db
      .select()
      .from(referralCodes)
      .where(eq(referralCodes.userId, user.id))
      .limit(1);

    let code: string;
    if (existing.length > 0) {
      code = existing[0].code;
    } else {
      code = await ensureUserReferralCode(user.id);
    }

    return NextResponse.json({
      ok: true,
      code,
      shareUrl: `${baseUrl}/register?ref=${encodeURIComponent(code)}`,
      uwgDisclosureRequired: true,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
