import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { getConfig, isLimP2pEnabled, type AppConfig } from "@/lib/config";
import { handleRouteError } from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

function isEscrowProviderConfigured(cfg: AppConfig): boolean {
  switch (cfg.escrowProvider) {
    case "mangopay":
      return Boolean(
        cfg.mangopay.clientId &&
          cfg.mangopay.apiKey &&
          cfg.mangopay.feesWalletId &&
          (!cfg.isProduction || cfg.mangopay.webhookSecret)
      );
    case "lemonway":
      return Boolean(
        cfg.lemonway.apiUrl &&
          cfg.lemonway.apiKey &&
          cfg.lemonway.accountId &&
          (!cfg.isProduction || cfg.lemonway.webhookSecret)
      );
    case "stripe":
      return Boolean(
        cfg.stripe.secretKey && (!cfg.isProduction || cfg.stripe.webhookSecret)
      );
    case "mock":
      return !(cfg.isProduction && cfg.appMode === "hosted");
  }
}

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const cfg = getConfig();

    return NextResponse.json({
      limP2pEnabled: isLimP2pEnabled(),
      provider: cfg.escrowProvider,
      configured: isEscrowProviderConfigured(cfg),
      userEscrow: {
        provider: user.escrowProvider ?? null,
        hasUser: Boolean(user.escrowUserId),
        hasWallet: Boolean(user.escrowWalletId),
        kycLevel: user.escrowKycLevel ?? "none",
        hasBankAccount: Boolean(user.escrowBankAccountId),
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
