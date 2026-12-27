import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, type Database } from "@/db";
import {
  commitmentPasses,
  contractCancellations,
  emailLogs,
  pactMembers,
  pacts,
  users,
  type ContractType,
  type User,
} from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getEncryptionKey } from "@/lib/config";
import { hmacSha256Hex, sha256Hex, timingSafeCompare } from "@/lib/crypto";
import {
  sendCancellationConfirmationEmail,
  sendCancellationVerificationEmail,
} from "@/lib/email";
import { isValidUuid } from "@/lib/media-security";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../_lib/http";

const CANCEL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const CONFIRM_SUBJECT_PREFIX_DE = "Kündigungsbestätigung";
const CONFIRM_SUBJECT_PREFIX_EN = "Cancellation Confirmation";

const cancelContractSchema = z.object({
  email: z.string().trim().email().max(254),
  contractType: z.enum([
    "season_pass",
    "lim_pact",
    "account_membership",
    "commitment_pass",
  ]),
  contractRef: z.string().trim().max(120).optional(),
  effectiveMode: z.enum(["immediate", "end_of_term"]).optional(),
  effectiveTiming: z.enum(["immediate", "end_of_term"]).optional(),
  reason: z.string().trim().max(1000).optional(),
});

const confirmCancellationBodySchema = z.object({
  confirmToken: z.string().trim().min(16).max(2048),
  cancellationId: z.string().uuid(),
});

interface CancelTokenPayload {
  cid: string;
  uid: string;
  mode: "immediate" | "end_of_term";
  exp: number;
}

function signCancellationToken(payload: CancelTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmacSha256Hex(getEncryptionKey(), `lockdin-cancel-v1:${encoded}`);
  return `${encoded}.${sig}`;
}

function verifyCancellationToken(token: string, expectedCancellationId: string): CancelTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, receivedSig] = parts;
  if (!encoded || !receivedSig) return null;

  const expectedSig = hmacSha256Hex(getEncryptionKey(), `lockdin-cancel-v1:${encoded}`);
  if (!timingSafeCompare(receivedSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<CancelTokenPayload>;
    if (
      typeof parsed.cid !== "string" ||
      typeof parsed.uid !== "string" ||
      (parsed.mode !== "immediate" && parsed.mode !== "end_of_term") ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (!isValidUuid(parsed.cid) || !isValidUuid(parsed.uid)) return null;
    if (parsed.cid !== expectedCancellationId) return null;
    if (parsed.exp <= Date.now()) return null;
    return parsed as CancelTokenPayload;
  } catch {
    return null;
  }
}

type DbTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function applyContractCancellationTx(
  tx: DbTx,
  params: {
    targetUser: User;
    contractType: ContractType;
    contractRef?: string | null;
    effectiveMode: "immediate" | "end_of_term";
    now: Date;
  }
): Promise<{
  effectiveAt: Date;
  activeLimPactsCount: number;
  activeLimPactNotice: string | null;
}> {
  const { targetUser, contractType, contractRef, effectiveMode, now } = params;

  let effectiveAt =
    effectiveMode === "immediate"
      ? now
      : contractType === "season_pass" &&
          targetUser.seasonPassExpiresAt &&
          targetUser.seasonPassExpiresAt.getTime() > now.getTime()
        ? targetUser.seasonPassExpiresAt
        : now;

  let activeLimPactsCount = 0;
  let activeLimPactNotice: string | null = null;

  if (contractType === "season_pass") {
    if (effectiveMode === "immediate") {
      await tx
        .update(users)
        .set({
          seasonPassTier: "none",
          seasonPassExpiresAt: null,
          seasonPassProvider: null,
          seasonPassExternalId: null,
          updatedAt: now,
        })
        .where(eq(users.id, targetUser.id));
    }
    // For end_of_term: preserve seasonPassExpiresAt AND seasonPassExternalId for audit & refund revocation.
  } else if (contractType === "commitment_pass") {
    const ref = contractRef?.trim();
    const userPasses = await tx
      .select()
      .from(commitmentPasses)
      .where(eq(commitmentPasses.userId, targetUser.id));

    for (const pass of userPasses) {
      const matchesRef =
        !ref ||
        (isValidUuid(ref) && (pass.id === ref || pass.pactId === ref)) ||
        (pass.externalPaymentId !== null && pass.externalPaymentId === ref);
      if (!matchesRef) continue;

      if (pass.status === "pending_payment") {
        await tx
          .update(commitmentPasses)
          .set({ status: "cancelled", updatedAt: now })
          .where(eq(commitmentPasses.id, pass.id));
      } else if (pass.status === "active") {
        if (effectiveMode === "immediate") {
          // Zero drop-off fee (§ 309 Nr. 5/6 BGB).
          await tx
            .update(commitmentPasses)
            .set({ status: "cancelled", updatedAt: now })
            .where(eq(commitmentPasses.id, pass.id));
          if (pass.pactId) {
            await tx
              .update(pacts)
              .set({ status: "cancelled", updatedAt: now })
              .where(and(eq(pacts.id, pass.pactId), eq(pacts.status, "active")));
          }
        } else if (pass.endsAt.getTime() > effectiveAt.getTime()) {
          effectiveAt = pass.endsAt;
        }
      }
    }
  } else if (contractType === "lim_pact" || contractType === "account_membership") {
    const ref = contractRef?.trim();
    const recruitingRows = await tx
      .select({ memberId: pactMembers.id, pactId: pacts.id, inviteCode: pacts.inviteCode })
      .from(pactMembers)
      .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
      .where(and(eq(pactMembers.userId, targetUser.id), eq(pacts.status, "recruiting")));

    for (const row of recruitingRows) {
      const matchesRef =
        !ref ||
        (isValidUuid(ref) && row.pactId === ref) ||
        row.inviteCode.toUpperCase() === ref.toUpperCase();
      if (matchesRef) {
        await tx
          .update(pactMembers)
          .set({ status: "withdrawn", teamLeaderboardConsent: false })
          .where(eq(pactMembers.id, row.memberId));
      }
    }

    const activeLimRows = await tx
      .select({ pactId: pacts.id, inviteCode: pacts.inviteCode })
      .from(pactMembers)
      .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
      .where(
        and(
          eq(pactMembers.userId, targetUser.id),
          eq(pacts.stakeMode, "locked_in_mode"),
          eq(pacts.status, "active")
        )
      );

    activeLimPactsCount = activeLimRows.filter(
      (r) =>
        !ref ||
        (isValidUuid(ref) && r.pactId === ref) ||
        r.inviteCode.toUpperCase() === ref.toUpperCase()
    ).length;

    if (activeLimPactsCount > 0) {
      activeLimPactNotice =
        targetUser.locale === "de"
          ? "Aktive Locked-In-Mode-Pacts laufen bis zum vereinbarten Laufzeitende bzw. zur Endabrechnung; eine Kündigung hebt bereits entstandene Verpflichtungen oder Strafen nicht rückwirkend auf."
          : "Active Locked-In Mode pacts run until their contracted term and final settlement; cancellation does not waive already-incurred penalties or obligations.";
    }
  }

  return { effectiveAt, activeLimPactsCount, activeLimPactNotice };
}

async function confirmCancellationByToken(
  cancellationId: string,
  confirmToken: string
): Promise<NextResponse> {
  const payload = verifyCancellationToken(confirmToken, cancellationId);
  if (!payload) {
    return jsonError(
      "INVALID_OR_EXPIRED_TOKEN",
      400,
      "The cancellation confirmation link is invalid or expired."
    );
  }

  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(contractCancellations)
      .where(eq(contractCancellations.id, cancellationId))
      .for("update")
      .limit(1);

    if (!row || row.userId !== payload.uid) {
      return {
        error: "NOT_FOUND" as const,
        status: 404,
        message: "Cancellation request not found.",
      };
    }

    // Single-use enforcement: confirmationEmailId is set to the verification email log on creation,
    // cleared to null while executing, and replaced with the final confirmation email log afterwards.
    if (!row.confirmationEmailId) {
      return {
        error: "ALREADY_CONFIRMED" as const,
        status: 409,
        message: "This cancellation request has already been confirmed.",
      };
    }

    const [mailRow] = await tx
      .select({ subject: emailLogs.subject })
      .from(emailLogs)
      .where(eq(emailLogs.id, row.confirmationEmailId))
      .limit(1);

    if (
      mailRow &&
      (mailRow.subject.startsWith(CONFIRM_SUBJECT_PREFIX_DE) ||
        mailRow.subject.startsWith(CONFIRM_SUBJECT_PREFIX_EN))
    ) {
      return {
        error: "ALREADY_CONFIRMED" as const,
        status: 409,
        message: "This cancellation request has already been confirmed.",
      };
    }

    const [targetUser] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, payload.uid), isNull(users.deletedAt)))
      .limit(1);

    if (!targetUser) {
      return {
        error: "NOT_FOUND" as const,
        status: 404,
        message: "Account not found.",
      };
    }

    const applied = await applyContractCancellationTx(tx, {
      targetUser,
      contractType: row.contractType,
      contractRef: row.contractRef,
      effectiveMode: payload.mode,
      now,
    });

    await tx
      .update(contractCancellations)
      .set({
        effectiveAt: applied.effectiveAt,
        confirmationEmailId: null,
      })
      .where(eq(contractCancellations.id, row.id));

    return { ok: true as const, row, targetUser, applied };
  });

  if ("error" in result && result.error) {
    return jsonError(result.error, result.status, result.message);
  }

  const emailResult = await sendCancellationConfirmationEmail({
    userId: result.targetUser.id,
    toEmail: result.targetUser.email,
    locale: result.targetUser.locale,
    contractType: result.row.contractType,
    contractRef: result.row.contractRef,
    effectiveAt: result.applied.effectiveAt,
  });

  await db
    .update(contractCancellations)
    .set({ confirmationEmailId: emailResult.id })
    .where(eq(contractCancellations.id, result.row.id));

  return NextResponse.json({
    ok: true,
    cancellationId: result.row.id,
    id: result.row.id,
    confirmationId: result.row.id,
    confirmed: true,
    confirmedAt: now.toISOString(),
    effectiveAt: result.applied.effectiveAt.toISOString(),
    activeLimPactsCount: result.applied.activeLimPactsCount,
    ...(result.applied.activeLimPactNotice
      ? { activeLimPactNotice: result.applied.activeLimPactNotice }
      : {}),
  });
}

/**
 * Non-mutating redirect to the § 312k BGB confirmation page so email security scanners/prefetchers
 * cannot prematurely consume the single-use cancellation token ([RT-H01]).
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id")?.trim() ?? "";
    const token = url.searchParams.get("token")?.trim() ?? "";

    if (!isValidUuid(id) || !token) {
      return jsonError("INVALID_REQUEST", 400, "Valid id and token query parameters are required.");
    }

    const baseUrl = getSafeAppBaseUrl(request).replace(/\/+$/, "");
    const targetUrl = `${baseUrl}/cancel?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`;
    const response = NextResponse.redirect(targetUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}

/**
 * § 312k BGB two-step contract cancellation button handler ([RT-H01]).
 * - Authenticated owner matching email: executes immediately and sends durable-medium confirmation.
 * - Unauthenticated caller (or mismatched session email): records receipt immediately without
 *   mutating account state, and sends a single-use verification link ONLY if the user exists.
 * - Also accepts `{ confirmToken, cancellationId }` to confirm a pending request via POST.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`cancel-contract:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    let rawJson: unknown;
    try {
      rawJson = await request.json();
    } catch {
      return jsonError("INVALID_JSON", 400, "Request body must be valid JSON.");
    }

    // Handle POST token confirmation flow before creation schema parsing.
    if (
      rawJson &&
      typeof rawJson === "object" &&
      ("confirmToken" in rawJson || "cancellationId" in rawJson)
    ) {
      const confirmParsed = confirmCancellationBodySchema.safeParse(rawJson);
      if (!confirmParsed.success) {
        return jsonError(
          "VALIDATION_ERROR",
          400,
          confirmParsed.error.issues[0]?.message ?? "Invalid confirmation payload."
        );
      }
      return confirmCancellationByToken(
        confirmParsed.data.cancellationId,
        confirmParsed.data.confirmToken
      );
    }

    const parsed = cancelContractSchema.safeParse(rawJson);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        400,
        parsed.error.issues[0]?.message ?? "Invalid request payload."
      );
    }
    const data = parsed.data;

    const sessionUser = await getSessionUser();
    const cleanEmail = data.email.trim().toLowerCase();
    const effectiveMode = data.effectiveMode ?? data.effectiveTiming ?? "end_of_term";
    const now = new Date();

    const matchedUsers = await db
      .select()
      .from(users)
      .where(and(eq(users.email, cleanEmail), isNull(users.deletedAt)))
      .limit(1);

    const targetUser = matchedUsers[0] ?? null;
    const isAuthenticatedOwner = Boolean(
      sessionUser &&
        targetUser &&
        sessionUser.id === targetUser.id &&
        sessionUser.email.trim().toLowerCase() === cleanEmail
    );

    // Branch A: Authenticated session owner -> execute immediately and send confirmation email.
    if (isAuthenticatedOwner && targetUser) {
      const { cancellation, applied } = await db.transaction(async (tx) => {
        const appliedResult = await applyContractCancellationTx(tx, {
          targetUser,
          contractType: data.contractType,
          contractRef: data.contractRef,
          effectiveMode,
          now,
        });

        const [inserted] = await tx
          .insert(contractCancellations)
          .values({
            userId: targetUser.id,
            email: cleanEmail,
            contractType: data.contractType,
            contractRef: data.contractRef || null,
            reason: data.reason || null,
            effectiveAt: appliedResult.effectiveAt,
          })
          .returning();

        return { cancellation: inserted, applied: appliedResult };
      });

      const emailResult = await sendCancellationConfirmationEmail({
        userId: targetUser.id,
        toEmail: cleanEmail,
        locale: targetUser.locale,
        contractType: data.contractType,
        contractRef: data.contractRef ?? null,
        effectiveAt: applied.effectiveAt,
      });

      await db
        .update(contractCancellations)
        .set({ confirmationEmailId: emailResult.id })
        .where(eq(contractCancellations.id, cancellation.id));

      return NextResponse.json({
        ok: true,
        cancellationId: cancellation.id,
        id: cancellation.id,
        confirmationId: cancellation.id,
        requiresEmailConfirmation: false,
        confirmedAt: cancellation.createdAt.toISOString(),
        createdAt: cancellation.createdAt.toISOString(),
        effectiveAt: applied.effectiveAt.toISOString(),
        activeLimPactsCount: applied.activeLimPactsCount,
        ...(applied.activeLimPactNotice
          ? { activeLimPactNotice: applied.activeLimPactNotice }
          : {}),
      });
    }

    // Branch B: Unauthenticated (or mismatched session) -> record receipt ONLY; NEVER mutate account state yet.
    const emailRl = await checkRateLimit(
      `cancel-contract-email:${sha256Hex(cleanEmail)}`,
      5,
      900
    );
    if (!emailRl.allowed) {
      return rateLimitResponse(emailRl.retryAfterSeconds);
    }

    const [cancellation] = await db
      .insert(contractCancellations)
      .values({
        userId: targetUser?.id ?? null,
        email: cleanEmail,
        contractType: data.contractType,
        contractRef: data.contractRef || null,
        reason: data.reason || null,
        effectiveAt: now,
      })
      .returning();

    // ONLY send verification email if a real non-deleted account exists (prevents spam bombing).
    if (targetUser) {
      const token = signCancellationToken({
        cid: cancellation.id,
        uid: targetUser.id,
        mode: effectiveMode,
        exp: now.getTime() + CANCEL_TOKEN_TTL_MS,
      });
      const baseUrl = getSafeAppBaseUrl(request).replace(/\/+$/, "");
      const confirmUrl = `${baseUrl}/cancel?id=${encodeURIComponent(
        cancellation.id
      )}&token=${encodeURIComponent(token)}`;

      const verifyEmail = await sendCancellationVerificationEmail({
        userId: targetUser.id,
        toEmail: targetUser.email,
        locale: targetUser.locale,
        contractType: data.contractType,
        confirmUrl,
        cancellationId: cancellation.id,
      });

      await db
        .update(contractCancellations)
        .set({ confirmationEmailId: verifyEmail.logId })
        .where(eq(contractCancellations.id, cancellation.id));
    }

    // Always return identical response shape to avoid leaking whether the email is registered.
    return NextResponse.json({
      ok: true,
      cancellationId: cancellation.id,
      id: cancellation.id,
      confirmationId: cancellation.id,
      requiresEmailConfirmation: true,
      confirmedAt: cancellation.createdAt.toISOString(),
      createdAt: cancellation.createdAt.toISOString(),
      effectiveAt: now.toISOString(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
