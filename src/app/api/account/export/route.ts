import { eq, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  commitmentCashbackEvents,
  commitmentPasses,
  contractCancellations,
  emailLogs,
  ezSettlements,
  freezeRequests,
  invoices,
  ledgerEntries,
  makeUpCredits,
  mirrorSnapshots,
  orderConfirmations,
  pactMembers,
  referralCodes,
  referralCommissions,
  smsLogs,
  weeklyEvaluations,
  workouts,
} from "@/db/schema";
import { requireSessionUser, sanitizeUserForClient } from "@/lib/auth";
import { handleRouteError } from "../../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();

    const [
      membershipRows,
      workoutRows,
      freezeRows,
      evaluationRows,
      makeUpRows,
      ledgerRows,
      ezRows,
      mirrorRows,
      invoiceRows,
      refCodeRows,
      refCommRows,
      smsRows,
      emailRows,
      orderRows,
      cancelRows,
      commitmentPassRows,
      commitmentEventRows,
    ] = await Promise.all([
      db.select().from(pactMembers).where(eq(pactMembers.userId, user.id)),
      db.select().from(workouts).where(eq(workouts.userId, user.id)),
      db.select().from(freezeRequests).where(eq(freezeRequests.userId, user.id)),
      db.select().from(weeklyEvaluations).where(eq(weeklyEvaluations.userId, user.id)),
      db.select().from(makeUpCredits).where(eq(makeUpCredits.userId, user.id)),
      db.select().from(ledgerEntries).where(eq(ledgerEntries.userId, user.id)),
      db
        .select()
        .from(ezSettlements)
        .where(
          or(eq(ezSettlements.fromUserId, user.id), eq(ezSettlements.toUserId, user.id))
        ),
      db
        .select({
          id: mirrorSnapshots.id,
          pactId: mirrorSnapshots.pactId,
          checkpointType: mirrorSnapshots.checkpointType,
          monthNumber: mirrorSnapshots.monthNumber,
          sha256: mirrorSnapshots.sha256,
          isPublicShame: mirrorSnapshots.isPublicShame,
          moderationStatus: mirrorSnapshots.moderationStatus,
          createdAt: mirrorSnapshots.createdAt,
          updatedAt: mirrorSnapshots.updatedAt,
        })
        .from(mirrorSnapshots)
        .where(eq(mirrorSnapshots.userId, user.id)),
      db.select().from(invoices).where(eq(invoices.userId, user.id)),
      db.select().from(referralCodes).where(eq(referralCodes.userId, user.id)),
      db
        .select()
        .from(referralCommissions)
        .where(
          or(
            eq(referralCommissions.referrerUserId, user.id),
            eq(referralCommissions.referredUserId, user.id)
          )
        ),
      db
        .select({
          id: smsLogs.id,
          toNumber: smsLogs.toNumber,
          purpose: smsLogs.purpose,
          provider: smsLogs.provider,
          status: smsLogs.status,
          createdAt: smsLogs.createdAt,
        })
        .from(smsLogs)
        .where(eq(smsLogs.userId, user.id)),
      db
        .select({
          id: emailLogs.id,
          toEmail: emailLogs.toEmail,
          template: emailLogs.template,
          subject: emailLogs.subject,
          provider: emailLogs.provider,
          status: emailLogs.status,
          bodyHash: emailLogs.bodyHash,
          createdAt: emailLogs.createdAt,
        })
        .from(emailLogs)
        .where(eq(emailLogs.userId, user.id)),
      db.select().from(orderConfirmations).where(eq(orderConfirmations.userId, user.id)),
      db
        .select()
        .from(contractCancellations)
        .where(eq(contractCancellations.userId, user.id)),
      db.select().from(commitmentPasses).where(eq(commitmentPasses.userId, user.id)),
      db
        .select()
        .from(commitmentCashbackEvents)
        .where(eq(commitmentCashbackEvents.userId, user.id)),
    ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      format: "GDPR_ART_20_DATA_EXPORT",
      profile: sanitizeUserForClient(user),
      escrow: {
        provider: user.escrowProvider,
        escrowUserId: user.escrowUserId,
        escrowWalletId: user.escrowWalletId,
        kycLevel: user.escrowKycLevel,
        hasBankAccount: Boolean(user.escrowBankAccountId),
      },
      memberships: membershipRows,
      workouts: workoutRows.map(({ photoStorageKey: _k, ...rest }) => ({
        ...rest,
        hasPhoto: Boolean(_k),
      })),
      freezes: freezeRows,
      evaluations: evaluationRows,
      makeups: makeUpRows,
      ledger: ledgerRows,
      ezSettlements: ezRows,
      mirrorSnapshots: mirrorRows,
      invoices: invoiceRows,
      referrals: {
        codes: refCodeRows,
        commissions: refCommRows,
      },
      smsLogs: smsRows,
      emailLogs: emailRows,
      orderConfirmations: orderRows,
      contractCancellations: cancelRows,
      commitmentPasses: commitmentPassRows,
      commitmentCashbackEvents: commitmentEventRows,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="lockdin-data-export.json"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
