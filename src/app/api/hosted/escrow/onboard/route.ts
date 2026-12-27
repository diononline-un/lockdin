import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isHostedMode, isLimP2pEnabled } from "@/lib/config";
import { getEscrowAdapter } from "@/lib/payments/escrow";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  rateLimitResponse,
} from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`escrow-onboard:${user.id}:${meta.ip}`, 5, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    if (!isHostedMode() || !isLimP2pEnabled()) {
      return jsonError(
        "LIM_P2P_DISABLED",
        403,
        "EU escrow onboarding is disabled pending BaFin/ZAG clearance."
      );
    }

    const baseUrl = getSafeAppBaseUrl(request);
    const returnUrl = `${baseUrl}/settings?escrow=return`;
    const adapter = getEscrowAdapter();

    // Perform external escrow HTTP calls strictly outside DB transactions.
    const ensured = await adapter.ensureUserAndWallet({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      currency: "EUR",
    });

    const onboarding = await adapter.createKycOnboardingUrl({
      escrowUserId: ensured.escrowUserId,
      returnUrl,
    });

    // Preserve an already-verified REGULAR KYC level on repeated onboarding calls.
    const nextKycLevel =
      user.escrowProvider === adapter.provider && user.escrowKycLevel === "regular"
        ? "regular"
        : ensured.kycLevel;

    await db
      .update(users)
      .set({
        escrowProvider: adapter.provider,
        escrowUserId: ensured.escrowUserId,
        escrowWalletId: ensured.escrowWalletId,
        escrowKycLevel: nextKycLevel,
        escrowBankAccountId:
          user.escrowProvider === adapter.provider ? user.escrowBankAccountId : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return NextResponse.json({
      ok: true,
      provider: adapter.provider,
      kycLevel: nextKycLevel,
      kycUrl: onboarding.url,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
