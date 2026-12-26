import React from "react";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  integrations,
  invoices,
  ledgerEntries,
  pactMembers,
  pacts,
  referralCodes,
  referralCommissions,
} from "@/db/schema";
import { getSessionUser, sanitizeUserForClient } from "@/lib/auth";
import {
  formatLegalValue,
  getConfig,
  isHostedMode,
  isLimP2pEnabled,
  isPublicShamePhotosEnabled,
} from "@/lib/config";
import { generateReferralCode } from "@/lib/crypto";
import { shouldUseMockStripe } from "@/lib/payments/stripe";
import { AppShell } from "@/components/AppShell";
import { SettingsClient } from "@/components/SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/settings");
  }

  const cfg = getConfig();
  const safeUser = sanitizeUserForClient(user);

  const [
    membershipRows,
    graceRows,
    integrationRows,
    invoiceRows,
    existingRefCodes,
    commissionRows,
  ] = await Promise.all([
    db
      .select({ status: pacts.status })
      .from(pactMembers)
      .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
      .where(eq(pactMembers.userId, user.id)),
    db
      .select({ id: ledgerEntries.id, status: ledgerEntries.status })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.userId, user.id)),
    db.select().from(integrations).where(eq(integrations.userId, user.id)),
    db
      .select()
      .from(invoices)
      .where(eq(invoices.userId, user.id))
      .orderBy(desc(invoices.createdAt))
      .limit(50),
    db
      .select()
      .from(referralCodes)
      .where(eq(referralCodes.userId, user.id))
      .limit(1),
    db
      .select()
      .from(referralCommissions)
      .where(eq(referralCommissions.referrerUserId, user.id)),
  ]);

  let refCode = existingRefCodes[0]?.code ?? null;
  if (!refCode) {
    const generated = generateReferralCode(8);
    try {
      const [inserted] = await db
        .insert(referralCodes)
        .values({ userId: user.id, code: generated, isActive: true })
        .onConflictDoNothing({ target: referralCodes.userId })
        .returning({ code: referralCodes.code });
      refCode = inserted?.code ?? generated;
    } catch {
      refCode = generated;
    }
  }

  const hasActivePact = membershipRows.some((m) => m.status === "active");

  const graceLedgerEntryIds = graceRows
    .filter((r) => r.status === "grace_period")
    .map((r) => r.id);

  let timezoneCooldownUntil: string | null = null;
  if (user.timezoneChangedAt) {
    const nextAllowed = user.timezoneChangedAt.getTime() + 30 * 24 * 60 * 60 * 1000;
    if (nextAllowed > Date.now()) {
      timezoneCooldownUntil = new Date(nextAllowed).toISOString();
    }
  }

  const hevy = integrationRows.find((i) => i.provider === "hevy");
  const strava = integrationRows.find((i) => i.provider === "strava");
  const iosShortcut = integrationRows.find((i) => i.provider === "ios_shortcut");

  let mockStripe = true;
  try {
    mockStripe = shouldUseMockStripe();
  } catch {
    mockStripe = false;
  }

  const referralTotals = commissionRows.reduce(
    (acc, row) => {
      if (row.status === "held") acc.heldCents += row.commissionCents;
      else if (row.status === "payable") acc.payableCents += row.commissionCents;
      else if (row.status === "paid") acc.paidCents += row.commissionCents;
      else if (row.status === "refunded") acc.refundedCents += row.commissionCents;
      return acc;
    },
    { heldCents: 0, payableCents: 0, paidCents: 0, refundedCents: 0 }
  );

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={{
        displayName: user.displayName,
        avatarInitials: user.avatarInitials,
        email: user.email,
      }}
    >
      <SettingsClient
        user={safeUser}
        appUrl={cfg.appUrl}
        operatorName={formatLegalValue(cfg.legal.companyName)}
        morProvider={cfg.morProvider}
        soloPriceCents={cfg.stripe.soloPassPriceEurCents}
        groupPriceCents={cfg.stripe.groupPassPriceEurCents}
        limP2pEnabled={isLimP2pEnabled()}
        publicShamePhotosEnabled={isPublicShamePhotosEnabled()}
        stripePublishableKey={cfg.stripe.publishableKey}
        stripeMockMode={mockStripe}
        vapidPublicKey={cfg.vapid.publicKey}
        hasActivePact={hasActivePact}
        graceLedgerEntryIds={graceLedgerEntryIds}
        timezoneCooldownUntil={timezoneCooldownUntil}
        hevyConnected={Boolean(hevy?.encryptedCredentials)}
        hevyWebhookToken={hevy?.webhookToken ?? null}
        stravaConnected={Boolean(strava?.encryptedCredentials)}
        iosWebhookToken={iosShortcut?.webhookToken ?? null}
        invoices={invoiceRows.map((inv) => ({
          id: inv.id,
          provider: inv.provider,
          kind: inv.kind,
          grossAmountCents: inv.grossAmountCents,
          vatAmountCents: inv.vatAmountCents,
          currency: inv.currency,
          status: inv.status,
          hostedReceiptUrl: inv.hostedReceiptUrl ?? null,
          createdAt: inv.createdAt.toISOString(),
        }))}
        referral={{
          code: refCode,
          ...referralTotals,
        }}
      />
    </AppShell>
  );
}
