import React from "react";
import { redirect } from "next/navigation";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  commitmentCashbackEvents,
  commitmentPasses,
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
  isCommitmentCashbackEnabled,
  isHostedMode,
  isLimP2pEnabled,
  isPublicShamePhotosEnabled,
} from "@/lib/config";
import {
  COMMITMENT_PASS_TIERS,
  computeCommitmentTierPricing,
  type CommitmentTierId,
} from "@/lib/engine/commitment-pass";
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
    commitmentPassRows,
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
    db
      .select()
      .from(commitmentPasses)
      .where(eq(commitmentPasses.userId, user.id))
      .orderBy(desc(commitmentPasses.createdAt))
      .limit(20),
  ]);

  const passIds = commitmentPassRows.map((p) => p.id);
  const commitmentEventRows =
    passIds.length > 0
      ? await db
          .select()
          .from(commitmentCashbackEvents)
          .where(inArray(commitmentCashbackEvents.commitmentPassId, passIds))
      : [];

  const eventsByPass = new Map<string, typeof commitmentEventRows>();
  for (const ev of commitmentEventRows) {
    const list = eventsByPass.get(ev.commitmentPassId) ?? [];
    list.push(ev);
    eventsByPass.set(ev.commitmentPassId, list);
  }

  const commitmentTierIds: CommitmentTierId[] = ["iron", "titanium", "obsidian"];
  const commitmentTiers = commitmentTierIds.map((tierId) => {
    const def = COMMITMENT_PASS_TIERS[tierId];
    const pricing = computeCommitmentTierPricing(tierId, cfg.commitmentPassServiceFeeCents);
    return {
      id: def.id,
      label: def.label,
      tagline: def.tagline,
      grossAmountCents: pricing.grossAmountCents,
      serviceFeeCents: pricing.serviceFeeCents,
      maxCashbackCents: pricing.maxCashbackCents,
      perBlockCashbackCents: pricing.perBlockCashbackCents,
    };
  });

  const serializedCommitmentPasses = commitmentPassRows.map((pass) => {
    const evs = eventsByPass.get(pass.id) ?? [];
    const blockStates: Array<"passed" | "missed" | "pending"> = new Array(
      Math.max(1, pass.blocksTotal)
    ).fill("pending");
    let hasBlockEvent = false;
    for (const ev of evs) {
      if (
        (ev.eventType === "block_passed" || ev.eventType === "block_missed") &&
        ev.blockIndex >= 0 &&
        ev.blockIndex < blockStates.length
      ) {
        blockStates[ev.blockIndex] = ev.eventType === "block_passed" ? "passed" : "missed";
        hasBlockEvent = true;
      }
    }
    if (!hasBlockEvent && pass.blocksEvaluated > 0) {
      for (let i = 0; i < Math.min(pass.blocksEvaluated, blockStates.length); i++) {
        blockStates[i] = i < pass.blocksPassed ? "passed" : "missed";
      }
    }
    return {
      id: pass.id,
      pactId: pass.pactId ?? null,
      tier: pass.tier,
      grossAmountCents: pass.grossAmountCents,
      serviceFeeCents: pass.serviceFeeCents,
      maxCashbackCents: pass.maxCashbackCents,
      earnedCashbackCents: pass.earnedCashbackCents,
      forfeitedCents: pass.forfeitedCents,
      refundedCashbackCents: pass.refundedCashbackCents,
      payoutCadence: pass.payoutCadence,
      minWorkoutsPerWeek: pass.minWorkoutsPerWeek,
      durationWeeks: pass.durationWeeks,
      blocksTotal: pass.blocksTotal,
      blocksPassed: pass.blocksPassed,
      blocksEvaluated: pass.blocksEvaluated,
      status: pass.status,
      currency: pass.currency,
      startsAt: pass.startsAt.toISOString(),
      endsAt: pass.endsAt.toISOString(),
      blockStates,
    };
  });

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
        commitmentCashbackEnabled={isCommitmentCashbackEnabled()}
        commitmentPassServiceFeeCents={cfg.commitmentPassServiceFeeCents}
        commitmentTiers={commitmentTiers}
        commitmentPasses={serializedCommitmentPasses}
        escrowProvider={cfg.escrowProvider}
        escrowKycLevel={user.escrowKycLevel ?? "none"}
        escrowWalletId={user.escrowWalletId ?? null}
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
