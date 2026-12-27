import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  activityEvents,
  commitmentPasses,
  contractCancellations,
  emailLogs,
  ezSettlements,
  freezeRequests,
  integrations,
  mirrorSnapshots,
  otpCodes,
  pactMembers,
  pacts,
  pushSubscriptions,
  referralCodes,
  sessions,
  shameReports,
  smsLogs,
  users,
  workouts,
  workoutVotes,
  type ActivityPayload,
} from "@/db/schema";
import { destroyCurrentSession, requireSessionUser } from "@/lib/auth";
import { randomToken, sha256Hex, verifyPassword } from "@/lib/crypto";
import { deleteStorageObject } from "@/lib/storage";
import { handleRouteError, jsonError, parseJsonBody } from "../../_lib/http";

const deleteAccountSchema = z.object({
  password: z.string().min(1).max(200).optional(),
  confirm: z.string().trim().optional(),
});

function scrubActivityPayload(payload: ActivityPayload | null): ActivityPayload | null {
  if (!payload) return null;
  const cleaned: ActivityPayload = {};
  const allowedKeys = new Set([
    "weekIndex",
    "workoutId",
    "source",
    "amountCents",
    "currency",
    "status",
  ]);
  for (const [key, value] of Object.entries(payload)) {
    if (allowedKeys.has(key)) {
      cleaned[key] = value;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

/**
 * GDPR Art. 17 Account Deletion ([K-05], [H-03], [RT-H06]):
 * ALWAYS 100% FREE — ZERO drop-off fee ever charged.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, deleteAccountSchema);
    if (!body.ok) return body.response;

    const confirmFlagOk = body.data.confirm === "DELETE";
    let passwordOk = false;
    if (body.data.password) {
      passwordOk = await verifyPassword(body.data.password, user.passwordHash);
    }

    if (!confirmFlagOk && !passwordOk) {
      return jsonError(
        "CONFIRMATION_REQUIRED",
        400,
        "Confirm deletion with your current password or confirm: \"DELETE\"."
      );
    }

    const now = new Date();
    const deletedEmail = `deleted_${user.id}@deleted.local`;
    const originalEmailLower = user.email.trim().toLowerCase();

    const storageKeysToDelete = await db.transaction(async (tx) => {
      // 1. Collect all workout & mirror capsule object keys for physical deletion.
      const [userWorkouts, userMirrors] = await Promise.all([
        tx
          .select({ photoStorageKey: workouts.photoStorageKey })
          .from(workouts)
          .where(eq(workouts.userId, user.id)),
        tx
          .select({ storageKey: mirrorSnapshots.storageKey })
          .from(mirrorSnapshots)
          .where(eq(mirrorSnapshots.userId, user.id)),
      ]);

      const keys: string[] = [];
      for (const w of userWorkouts) {
        if (w.photoStorageKey) keys.push(w.photoStorageKey);
      }
      for (const m of userMirrors) {
        if (m.storageKey) keys.push(m.storageKey);
      }

      // 2. Strip photos, hashes, titles, metrics, notes, and appeal notes from workouts.
      await tx
        .update(workouts)
        .set({
          photoStorageKey: null,
          photoSha256: null,
          title: "Workout",
          metricsJson: null,
          note: null,
          appealNote: null,
          updatedAt: now,
        })
        .where(eq(workouts.userId, user.id));

      // 3. Delete private records, mirrors, push endpoints, integrations, sessions, OTPs, referral codes.
      await Promise.all([
        tx.delete(mirrorSnapshots).where(eq(mirrorSnapshots.userId, user.id)),
        tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id)),
        tx.delete(integrations).where(eq(integrations.userId, user.id)),
        tx.delete(sessions).where(eq(sessions.userId, user.id)),
        tx.delete(otpCodes).where(eq(otpCodes.userId, user.id)),
        tx.delete(referralCodes).where(eq(referralCodes.userId, user.id)),
      ]);

      // 4. Scrub free-text fields, emails, and reporter links across audit/support tables ([RT-H06]).
      await Promise.all([
        tx
          .update(freezeRequests)
          .set({ reason: null })
          .where(eq(freezeRequests.userId, user.id)),
        tx
          .update(smsLogs)
          .set({ toNumber: "[deleted]" })
          .where(eq(smsLogs.userId, user.id)),
        tx
          .update(emailLogs)
          .set({ toEmail: "[deleted]" })
          .where(or(eq(emailLogs.userId, user.id), eq(emailLogs.toEmail, originalEmailLower))),
        tx
          .update(contractCancellations)
          .set({ email: "[deleted]", reason: null })
          .where(
            or(
              eq(contractCancellations.userId, user.id),
              eq(contractCancellations.email, originalEmailLower)
            )
          ),
        tx
          .update(workoutVotes)
          .set({ reason: null })
          .where(eq(workoutVotes.voterId, user.id)),
        tx
          .update(ezSettlements)
          .set({ declineReason: null })
          .where(or(eq(ezSettlements.fromUserId, user.id), eq(ezSettlements.toUserId, user.id))),
        tx
          .update(shameReports)
          .set({ reporterUserId: null })
          .where(eq(shameReports.reporterUserId, user.id)),
      ]);

      // 5. Scrub display names, messages, and free-text notes from activity events.
      const events = await tx
        .select({ id: activityEvents.id, payloadJson: activityEvents.payloadJson })
        .from(activityEvents)
        .where(eq(activityEvents.userId, user.id));

      for (const event of events) {
        await tx
          .update(activityEvents)
          .set({ payloadJson: scrubActivityPayload(event.payloadJson) })
          .where(eq(activityEvents.id, event.id));
      }

      // 6. Clean up recruiting pacts (transfer creator role if signed peers remain) and withdraw active memberships (FREE — zero fee).
      const memberships = await tx
        .select({
          memberId: pactMembers.id,
          pactId: pacts.id,
          pactStatus: pacts.status,
          pactCreatorId: pacts.creatorId,
        })
        .from(pactMembers)
        .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
        .where(eq(pactMembers.userId, user.id));

      for (const m of memberships) {
        if (m.pactStatus === "recruiting") {
          await tx.delete(pactMembers).where(eq(pactMembers.id, m.memberId));

          if (m.pactCreatorId === user.id) {
            const remainingSigned = await tx
              .select({ id: pactMembers.id, userId: pactMembers.userId })
              .from(pactMembers)
              .where(
                and(
                  eq(pactMembers.pactId, m.pactId),
                  ne(pactMembers.userId, user.id),
                  eq(pactMembers.status, "signed")
                )
              )
              .orderBy(asc(pactMembers.signedAt), asc(pactMembers.createdAt))
              .limit(1);

            if (remainingSigned.length === 0) {
              await tx
                .update(pacts)
                .set({ status: "cancelled", updatedAt: now })
                .where(and(eq(pacts.id, m.pactId), eq(pacts.status, "recruiting")));
            } else {
              const nextCreator = remainingSigned[0];
              await tx
                .update(pacts)
                .set({ creatorId: nextCreator.userId, updatedAt: now })
                .where(and(eq(pacts.id, m.pactId), eq(pacts.status, "recruiting")));
              await tx
                .update(pactMembers)
                .set({ role: "creator" })
                .where(eq(pactMembers.id, nextCreator.id));
            }
          }
        } else if (m.pactStatus === "active") {
          await tx
            .update(pactMembers)
            .set({ status: "withdrawn", teamLeaderboardConsent: false })
            .where(
              and(
                eq(pactMembers.id, m.memberId),
                inArray(pactMembers.status, ["invited", "signed", "active"])
              )
            );
        }
      }

      // Reset teamLeaderboardConsent on ALL remaining memberships of the deleted user.
      await tx
        .update(pactMembers)
        .set({ teamLeaderboardConsent: false })
        .where(eq(pactMembers.userId, user.id));

      // Cancel any pending_payment or active Commitment Cashback Passes (zero fee, MITTEL-06).
      const cancelledPasses = await tx
        .update(commitmentPasses)
        .set({ status: "cancelled", updatedAt: now })
        .where(
          and(
            eq(commitmentPasses.userId, user.id),
            inArray(commitmentPasses.status, ["pending_payment", "active"])
          )
        )
        .returning({ pactId: commitmentPasses.pactId });

      for (const cp of cancelledPasses) {
        if (cp.pactId) {
          await tx
            .update(pacts)
            .set({ status: "cancelled", updatedAt: now })
            .where(and(eq(pacts.id, cp.pactId), eq(pacts.status, "active")));
        }
      }

      // 7. Anonymize user row and clear all public flags, billing/escrow IDs, pass & referral linkage.
      await tx
        .update(users)
        .set({
          email: deletedEmail,
          normalizedEmail: deletedEmail,
          passwordHash: `deleted_${sha256Hex(randomToken(32))}`,
          displayName: "Deleted User",
          avatarInitials: "DU",
          paypalMeHandle: null,
          phoneNumber: null,
          phoneVerifiedAt: null,
          smsAlertsEnabled: false,
          publicLeaderboardOptIn: false,
          publicShameOptIn: false,
          publicShamePhotosOptIn: false,
          cycleRecoveryOptIn: false,
          art9ConsentRevokedAt: user.art9ConsentAt ? now : null,
          stripeCustomerId: null,
          stripeDefaultPaymentMethodId: null,
          stripeCardFingerprint: null,
          stripeConnectAccountId: null,
          stripeConnectPayoutsEnabled: false,
          escrowProvider: null,
          escrowUserId: null,
          escrowWalletId: null,
          escrowKycLevel: "none",
          escrowBankAccountId: null,
          referredByUserId: null,
          referredByCode: null,
          seasonPassTier: "none",
          seasonPassExpiresAt: null,
          seasonPassProvider: null,
          seasonPassExternalId: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));

      return keys;
    });

    // Physically delete every collected storage object outside the DB transaction.
    if (storageKeysToDelete.length > 0) {
      const results = await Promise.allSettled(
        storageKeysToDelete.map((key) => deleteStorageObject(key))
      );
      for (const r of results) {
        if (r.status === "rejected") {
          console.error("[LOCKDIN][DELETE_ACCOUNT] Storage cleanup failed:", r.reason);
        }
      }
    }

    // 9. Destroy active session cookie.
    await destroyCurrentSession();

    return NextResponse.json({
      ok: true,
      dropOffFeeCents: 0,
      deletedObjects: storageKeysToDelete.length,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
