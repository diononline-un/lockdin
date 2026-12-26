import { and, desc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { referralCodes, sessions, users } from "@/db/schema";
import { createSession, isValidIanaTimezone, sanitizeUserForClient } from "@/lib/auth";
import { hashPassword, normalizeEmailForDedup } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/rate-limit";
import { checkAntiSelfReferral } from "@/lib/referrals";
import {
  computeAvatarInitials,
  getRequestMeta,
  handleRouteError,
  isPgUniqueViolation,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
  setLocaleCookie,
  TERMS_VERSION,
} from "../../_lib/http";

const registerSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  displayName: z.string().trim().min(1).max(80),
  age18Confirmed: z.literal(true, {
    errorMap: () => ({ message: "You must confirm that you are at least 18 years old." }),
  }),
  termsAccepted: z.literal(true, {
    errorMap: () => ({ message: "You must accept the Terms of Service." }),
  }),
  privacyAccepted: z.literal(true, {
    errorMap: () => ({ message: "You must accept the Privacy Policy." }),
  }),
  referralCode: z.string().trim().max(40).optional(),
  timezone: z.string().trim().max(64).optional(),
  locale: z.enum(["en", "de"]).optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`register:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, registerSchema);
    if (!body.ok) return body.response;

    const cleanEmail = body.data.email.trim().toLowerCase();
    const normalizedEmail = normalizeEmailForDedup(cleanEmail);
    const timezone = body.data.timezone?.trim() || "Europe/Berlin";

    if (!isValidIanaTimezone(timezone)) {
      return jsonError("TIMEZONE_INVALID", 400, "Invalid IANA timezone identifier.");
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);

    if (existing.length > 0) {
      return jsonError("EMAIL_TAKEN", 409, "An account with this email already exists.");
    }

    let referredByUserId: string | null = null;
    let referredByCode: string | null = null;

    if (body.data.referralCode) {
      const cleanRef = body.data.referralCode.trim().toUpperCase();
      if (cleanRef) {
        const refRows = await db
          .select({
            code: referralCodes.code,
            isActive: referralCodes.isActive,
            referrer: users,
          })
          .from(referralCodes)
          .innerJoin(users, eq(referralCodes.userId, users.id))
          .where(
            and(
              eq(referralCodes.code, cleanRef),
              eq(referralCodes.isActive, true),
              isNull(users.deletedAt)
            )
          )
          .limit(1);

        if (refRows.length > 0) {
          const { code, referrer } = refRows[0];
          const recentSessions = await db
            .select({ ipHash: sessions.ipHash })
            .from(sessions)
            .where(eq(sessions.userId, referrer.id))
            .orderBy(desc(sessions.createdAt))
            .limit(10);

          const referrerRecentIpHashes = recentSessions
            .map((s) => s.ipHash)
            .filter((h): h is string => Boolean(h));

          const antiSelf = checkAntiSelfReferral({
            referrerUser: referrer,
            referredUser: {
              id: "pending-new-user",
              email: cleanEmail,
              normalizedEmail,
              stripeCardFingerprint: null,
            },
            ipHash: meta.ip === "local" ? null : meta.ipHash,
            referrerRecentIpHashes,
          });

          if (antiSelf.allowed) {
            referredByUserId = referrer.id;
            referredByCode = code;
          }
        }
      }
    }

    const passwordHash = await hashPassword(body.data.password);
    const now = new Date();
    const locale = body.data.locale ?? "en";

    let createdUser;
    try {
      const [inserted] = await db
        .insert(users)
        .values({
          email: cleanEmail,
          normalizedEmail,
          passwordHash,
          displayName: body.data.displayName,
          avatarInitials: computeAvatarInitials(body.data.displayName),
          timezone,
          locale,
          age18ConfirmedAt: now,
          termsAcceptedAt: now,
          termsVersion: TERMS_VERSION,
          privacyAcceptedAt: now,
          referredByUserId,
          referredByCode,
        })
        .returning();
      createdUser = inserted;
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        return jsonError("EMAIL_TAKEN", 409, "An account with this email already exists.");
      }
      throw err;
    }

    await createSession(createdUser.id, { userAgent: meta.userAgent, ip: meta.ip });

    const response = NextResponse.json(
      { user: sanitizeUserForClient(createdUser) },
      { status: 201 }
    );
    setLocaleCookie(response, locale);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
