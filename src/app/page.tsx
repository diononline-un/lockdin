import React from "react";
import {
  getConfig,
  isCommitmentCashbackEnabled,
  isHostedMode,
  isLimP2pEnabled,
} from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { LandingView } from "@/components/LandingView";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cfg = getConfig();
  let sessionUser = null;
  try {
    sessionUser = await getSessionUser();
  } catch {
    sessionUser = null;
  }

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={
        sessionUser
          ? {
              displayName: sessionUser.displayName,
              avatarInitials: sessionUser.avatarInitials,
              email: sessionUser.email,
            }
          : null
      }
    >
      <LandingView
        isAuthenticated={Boolean(sessionUser)}
        limP2pEnabled={isLimP2pEnabled()}
        commitmentCashbackEnabled={isCommitmentCashbackEnabled()}
        commitmentPassServiceFeeCents={cfg.commitmentPassServiceFeeCents}
        soloPriceCents={cfg.stripe.soloPassPriceEurCents}
        groupPriceCents={cfg.stripe.groupPassPriceEurCents}
      />
    </AppShell>
  );
}
