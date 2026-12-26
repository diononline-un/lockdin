import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isHostedMode, isLimP2pEnabled } from "@/lib/config";
import {
  checkConnectPayoutsEnabled,
  createConnectExpressAccount,
  createConnectOnboardingLink,
} from "@/lib/payments/stripe";
import { getSafeAppBaseUrl, handleRouteError, jsonError } from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError(
        "SELF_HOSTED_MODE",
        403,
        "Stripe Connect onboarding is only available in hosted mode."
      );
    }
    if (!isLimP2pEnabled()) {
      return jsonError(
        "LIM_DISABLED",
        403,
        "Locked-In Mode (LIM) is disabled pending BaFin/ZAG clearance."
      );
    }

    const user = await requireSessionUser();
    let accountId = user.stripeConnectAccountId;

    if (!accountId) {
      const created = await createConnectExpressAccount({
        userId: user.id,
        email: user.email,
      });
      accountId = created.accountId;

      await db
        .update(users)
        .set({
          stripeConnectAccountId: accountId,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
    }

    const baseUrl = getSafeAppBaseUrl(request);
    const link = await createConnectOnboardingLink({
      accountId,
      refreshUrl: `${baseUrl}/settings?connect=refresh`,
      returnUrl: `${baseUrl}/settings?connect=return`,
    });

    return NextResponse.json({
      ok: true,
      accountId,
      url: link.url,
      mock: link.mock,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function GET(): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError(
        "SELF_HOSTED_MODE",
        403,
        "Stripe Connect status is only available in hosted mode."
      );
    }
    if (!isLimP2pEnabled()) {
      return jsonError(
        "LIM_DISABLED",
        403,
        "Locked-In Mode (LIM) is disabled pending BaFin/ZAG clearance."
      );
    }

    const user = await requireSessionUser();
    if (!user.stripeConnectAccountId) {
      return NextResponse.json({
        connected: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
      });
    }

    // Refresh live payouts_enabled flag from Stripe ([M-01]).
    const status = await checkConnectPayoutsEnabled(user.stripeConnectAccountId);
    if (status.payoutsEnabled !== user.stripeConnectPayoutsEnabled) {
      await db
        .update(users)
        .set({
          stripeConnectPayoutsEnabled: status.payoutsEnabled,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
    }

    return NextResponse.json({
      connected: true,
      accountId: user.stripeConnectAccountId,
      payoutsEnabled: status.payoutsEnabled,
      detailsSubmitted: status.detailsSubmitted,
      mock: status.mock,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
