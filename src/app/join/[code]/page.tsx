import React from "react";
import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { AlertCircle } from "lucide-react";
import { db } from "@/db";
import { pactMembers, pacts, users } from "@/db/schema";
import { formatLegalValue, getConfig, isHostedMode, isLimP2pEnabled } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { getServerI18n } from "@/lib/i18n/server";
import { normalizeInviteCode } from "@/lib/presets";
import { AppShell } from "@/components/AppShell";
import { JoinPactClient } from "@/components/JoinPactClient";

export const dynamic = "force-dynamic";

export default async function JoinPactPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const cleanCode = normalizeInviteCode(code);
  const { t } = await getServerI18n();
  const cfg = getConfig();

  let sessionUser = null;
  try {
    sessionUser = await getSessionUser();
  } catch {
    sessionUser = null;
  }

  let pactRow:
    | {
        pact: typeof pacts.$inferSelect;
        creatorName: string;
        memberCount: number;
        isAlreadyMember: boolean;
      }
    | null = null;

  try {
    const found = await db
      .select({
        pact: pacts,
        creatorName: users.displayName,
      })
      .from(pacts)
      .innerJoin(users, eq(pacts.creatorId, users.id))
      .where(eq(pacts.inviteCode, cleanCode))
      .limit(1);

    if (found.length > 0) {
      const targetPact = found[0].pact;
      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(pactMembers)
        .where(eq(pactMembers.pactId, targetPact.id));

      let isAlreadyMember = false;
      if (sessionUser) {
        const existing = await db
          .select({ id: pactMembers.id })
          .from(pactMembers)
          .where(
            sql`${pactMembers.pactId} = ${targetPact.id} AND ${pactMembers.userId} = ${sessionUser.id}`
          )
          .limit(1);
        isAlreadyMember = existing.length > 0;
      }

      pactRow = {
        pact: targetPact,
        creatorName: found[0].creatorName,
        memberCount: Number(countRow?.count ?? 1),
        isAlreadyMember,
      };
    }
  } catch {
    pactRow = null;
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
      {!pactRow ? (
        <div className="max-w-lg mx-auto py-12 surface-panel p-8 flex flex-col items-center text-center gap-4">
          <AlertCircle className="w-8 h-8 text-[var(--accent-orange)]" />
          <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
            {t.joinPact.invalidCodeTitle}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{t.joinPact.invalidCodeBody}</p>
          <Link href="/" className="btn-ghost text-sm">
            {t.legal.backHome}
          </Link>
        </div>
      ) : (
        <JoinPactClient
          pact={{
            id: pactRow.pact.id,
            title: pactRow.pact.title,
            stakeMode: pactRow.pact.stakeMode,
            payoutRule: pactRow.pact.payoutRule,
            status: pactRow.pact.status,
            durationWeeks: pactRow.pact.durationWeeks,
            workoutsPerWeek: pactRow.pact.workoutsPerWeek,
            penaltyCents: pactRow.pact.penaltyCents,
            currency: pactRow.pact.currency,
            startDate: pactRow.pact.startDate,
            rulesJson: pactRow.pact.rulesJson,
            rulesHash: pactRow.pact.rulesHash,
            inviteCode: pactRow.pact.inviteCode,
            creatorName: pactRow.creatorName,
            memberCount: pactRow.memberCount,
            groupPassSponsored: Boolean(pactRow.pact.fundedByGroupPassOwnerId),
          }}
          isAuthenticated={Boolean(sessionUser)}
          isAlreadyMember={pactRow.isAlreadyMember}
          limP2pEnabled={isLimP2pEnabled()}
          operatorName={formatLegalValue(cfg.legal.companyName)}
        />
      )}
    </AppShell>
  );
}
