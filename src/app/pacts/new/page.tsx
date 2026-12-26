import React from "react";
import { redirect } from "next/navigation";
import type { PresetId } from "@/db/schema";
import { formatLegalValue, getConfig, isHostedMode, isLimP2pEnabled } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { getTodayDateInTimezone } from "@/lib/engine/contract";
import { presetIdSchema } from "@/lib/presets";
import { AppShell } from "@/components/AppShell";
import { NewPactClient } from "@/components/NewPactClient";

export const dynamic = "force-dynamic";

export default async function NewPactPage({
  searchParams,
}: {
  searchParams: Promise<{ preset?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/pacts/new");
  }

  const sp = await searchParams;
  const parsedPreset = presetIdSchema.safeParse(sp.preset);
  const initialPresetId: PresetId = parsedPreset.success ? parsedPreset.data : "standard_pact";

  const cfg = getConfig();
  const todayIso = getTodayDateInTimezone(user.timezone || "Europe/Berlin");

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={{
        displayName: user.displayName,
        avatarInitials: user.avatarInitials,
        email: user.email,
      }}
    >
      <NewPactClient
        initialPresetId={initialPresetId}
        todayIso={todayIso}
        limP2pEnabled={isLimP2pEnabled()}
        platformLimFeePct={cfg.platformLimFeePct}
        operatorName={formatLegalValue(cfg.legal.companyName)}
      />
    </AppShell>
  );
}
