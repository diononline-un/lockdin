import { and, desc, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "../db";
import {
  otpCodes,
  sessions,
  users,
  type LocaleCode,
  type OtpPurpose,
  type SeasonPassProvider,
  type SeasonPassTier,
  type Session,
  type User,
} from "../db/schema";
import { generateNumericOtp, randomToken, sha256Hex, timingSafeCompare } from "./crypto";

export const SESSION_COOKIE_NAME = "lockdin_session";
const SESSION_TTL_DAYS = 30;
const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const TIMEZONE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export class UnauthorizedError extends Error {
  readonly status = 401;
  readonly code = "UNAUTHORIZED";

  constructor(message = "Authentication required.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  avatarInitials: string;
  timezone: string;
  timezoneChangedAt: string | null;
  locale: LocaleCode;
  age18ConfirmedAt: string | null;
  termsAcceptedAt: string | null;
  termsVersion: string | null;
  privacyAcceptedAt: string | null;
  art9ConsentAt: string | null;
  art9ConsentRevokedAt: string | null;
  cycleRecoveryOptIn: boolean;
  publicLeaderboardOptIn: boolean;
  publicShameOptIn: boolean;
  publicShamePhotosOptIn: boolean;
  paypalMeHandle: string | null;
  phoneNumberMasked: string | null;
  phoneVerifiedAt: string | null;
  smsAlertsEnabled: boolean;
  hasPaymentMethod: boolean;
  hasStripeConnectAccount: boolean;
  stripeConnectPayoutsEnabled: boolean;
  seasonPassTier: SeasonPassTier;
  seasonPassExpiresAt: string | null;
  seasonPassProvider: SeasonPassProvider | null;
  referredByCode: string | null;
  createdAt: string;
}

export interface SessionContext {
  user: User;
  session: Session;
}

function maskPhoneNumber(phone: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-3)}`;
}

/**
 * Strips password hashes, payment identifiers, and sensitive fields before sending user state to clients.
 */
export function sanitizeUserForClient(user: User): SafeUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarInitials: user.avatarInitials,
    timezone: user.timezone,
    timezoneChangedAt: user.timezoneChangedAt ? user.timezoneChangedAt.toISOString() : null,
    locale: user.locale,
    age18ConfirmedAt: user.age18ConfirmedAt ? user.age18ConfirmedAt.toISOString() : null,
    termsAcceptedAt: user.termsAcceptedAt ? user.termsAcceptedAt.toISOString() : null,
    termsVersion: user.termsVersion ?? null,
    privacyAcceptedAt: user.privacyAcceptedAt ? user.privacyAcceptedAt.toISOString() : null,
    art9ConsentAt: user.art9ConsentAt ? user.art9ConsentAt.toISOString() : null,
    art9ConsentRevokedAt: user.art9ConsentRevokedAt
      ? user.art9ConsentRevokedAt.toISOString()
      : null,
    cycleRecoveryOptIn: user.cycleRecoveryOptIn,
    publicLeaderboardOptIn: user.publicLeaderboardOptIn,
    publicShameOptIn: user.publicShameOptIn,
    publicShamePhotosOptIn: user.publicShamePhotosOptIn,
    paypalMeHandle: user.paypalMeHandle ?? null,
    phoneNumberMasked: maskPhoneNumber(user.phoneNumber),
    phoneVerifiedAt: user.phoneVerifiedAt ? user.phoneVerifiedAt.toISOString() : null,
    smsAlertsEnabled: user.smsAlertsEnabled,
    hasPaymentMethod: Boolean(user.stripeDefaultPaymentMethodId),
    hasStripeConnectAccount: Boolean(user.stripeConnectAccountId),
    stripeConnectPayoutsEnabled: user.stripeConnectPayoutsEnabled,
    seasonPassTier: user.seasonPassTier,
    seasonPassExpiresAt: user.seasonPassExpiresAt ? user.seasonPassExpiresAt.toISOString() : null,
    seasonPassProvider: user.seasonPassProvider ?? null,
    referredByCode: user.referredByCode ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

function getSessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  };
}

export async function createSession(
  userId: string,
  meta?: { userAgent?: string | null; ip?: string | null }
): Promise<{ session: Session; tokenHash: string; expiresAt: Date }> {
  const token = randomToken(32);
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const [session] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash,
      userAgent: meta?.userAgent ? meta.userAgent.slice(0, 512) : null,
      ipHash: meta?.ip ? sha256Hex(meta.ip) : null,
      expiresAt,
    })
    .returning();

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions(expiresAt));

  return { session, tokenHash, expiresAt };
}

export async function getSessionContext(): Promise<SessionContext | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const tokenHash = sha256Hex(token);
  const now = new Date();

  const rows = await db
    .select({
      session: sessions,
      user: users,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, now),
        isNull(users.deletedAt)
      )
    )
    .limit(1);

  if (rows.length === 0) return null;
  return rows[0];
}

export async function getSessionUser(): Promise<User | null> {
  const ctx = await getSessionContext();
  return ctx?.user ?? null;
}

export async function requireSessionUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) {
    throw new UnauthorizedError();
  }
  return user;
}

export async function destroyCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    const tokenHash = sha256Hex(token);
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });
}

/**
 * Revokes all other sessions for a user while preserving the active session (e.g., on password change [M-01]).
 */
export async function revokeOtherSessions(userId: string, keepTokenHash: string): Promise<void> {
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, keepTokenHash)));
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

function normalizeOtpTarget(purpose: OtpPurpose, target: string): string {
  const trimmed = target.trim();
  if (purpose === "password_reset") {
    return trimmed.toLowerCase();
  }
  // Phone verification: keep leading '+' and digits only
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  return hasPlus ? `+${digits}` : digits;
}

function hashOtpCode(purpose: OtpPurpose, normalizedTarget: string, code: string): string {
  return sha256Hex(`lockdin-otp:${purpose}:${normalizedTarget}:${code}`);
}

export interface IssueOtpResult {
  id: string;
  code: string;
  expiresAt: Date;
}

/**
 * Issues a fresh 6-digit OTP code ([H-06]):
 * 1. Atomically invalidates ALL prior unconsumed OTPs for `(target, purpose)`.
 * 2. Inserts a new domain-separated SHA-256 hashed OTP.
 *
 * SECURITY: Never expose `result.code` in HTTP responses when `NODE_ENV === "production"`.
 */
export async function issueOtpCode(params: {
  userId?: string | null;
  purpose: OtpPurpose;
  target: string;
  ttlMinutes?: number;
}): Promise<IssueOtpResult> {
  const normalizedTarget = normalizeOtpTarget(params.purpose, params.target);
  const ttlMinutes = Math.max(1, Math.min(60, Math.trunc(params.ttlMinutes ?? 10)));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
  const code = generateNumericOtp(6);
  const codeHash = hashOtpCode(params.purpose, normalizedTarget, code);

  const inserted = await db.transaction(async (tx) => {
    await tx
      .update(otpCodes)
      .set({ invalidatedAt: now })
      .where(
        and(
          eq(otpCodes.target, normalizedTarget),
          eq(otpCodes.purpose, params.purpose),
          isNull(otpCodes.consumedAt),
          isNull(otpCodes.invalidatedAt)
        )
      );

    const [created] = await tx
      .insert(otpCodes)
      .values({
        userId: params.userId ?? null,
        purpose: params.purpose,
        target: normalizedTarget,
        codeHash,
        attempts: 0,
        expiresAt,
      })
      .returning({ id: otpCodes.id });

    return created;
  });

  return {
    id: inserted.id,
    code,
    expiresAt,
  };
}

export type ConsumeOtpResult =
  | { ok: true; userId: string | null }
  | { ok: false; error: "OTP_INVALID" | "OTP_LOCKED" };

/**
 * Atomically verifies and consumes ONLY the latest active OTP ([H-06]).
 * Enforces `attempts < 5` atomically inside SQL so parallel brute-force requests cannot bypass the cap.
 */
export async function consumeOtpCode(params: {
  purpose: OtpPurpose;
  target: string;
  code: string;
  userId?: string;
}): Promise<ConsumeOtpResult> {
  const normalizedTarget = normalizeOtpTarget(params.purpose, params.target);
  const cleanCode = params.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, error: "OTP_INVALID" };
  }

  const now = new Date();
  const conditions = [
    eq(otpCodes.target, normalizedTarget),
    eq(otpCodes.purpose, params.purpose),
    isNull(otpCodes.consumedAt),
    isNull(otpCodes.invalidatedAt),
    gt(otpCodes.expiresAt, now),
  ];
  if (params.userId !== undefined) {
    conditions.push(eq(otpCodes.userId, params.userId));
  }

  const latestRows = await db
    .select()
    .from(otpCodes)
    .where(and(...conditions))
    .orderBy(desc(otpCodes.createdAt), desc(otpCodes.id))
    .limit(1);

  if (latestRows.length === 0) {
    return { ok: false, error: "OTP_INVALID" };
  }

  const latest = latestRows[0];

  const [incremented] = await db
    .update(otpCodes)
    .set({ attempts: sql`${otpCodes.attempts} + 1` })
    .where(
      and(
        eq(otpCodes.id, latest.id),
        lt(otpCodes.attempts, MAX_OTP_ATTEMPTS),
        isNull(otpCodes.consumedAt),
        isNull(otpCodes.invalidatedAt),
        gt(otpCodes.expiresAt, now)
      )
    )
    .returning();

  if (!incremented) {
    return {
      ok: false,
      error: latest.attempts >= MAX_OTP_ATTEMPTS ? "OTP_LOCKED" : "OTP_INVALID",
    };
  }

  const expectedHash = hashOtpCode(params.purpose, normalizedTarget, cleanCode);
  if (!timingSafeCompare(expectedHash, incremented.codeHash)) {
    return {
      ok: false,
      error: incremented.attempts >= MAX_OTP_ATTEMPTS ? "OTP_LOCKED" : "OTP_INVALID",
    };
  }

  const [consumed] = await db
    .update(otpCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(otpCodes.id, incremented.id),
        isNull(otpCodes.consumedAt),
        isNull(otpCodes.invalidatedAt)
      )
    )
    .returning({ userId: otpCodes.userId });

  if (!consumed) {
    return { ok: false, error: "OTP_INVALID" };
  }

  return { ok: true, userId: consumed.userId ?? null };
}

export function isValidIanaTimezone(timezone: string): boolean {
  const trimmed = timezone.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export type TimezoneValidationResult =
  | { ok: true; unchanged: boolean }
  | {
      ok: false;
      code:
        | "TIMEZONE_INVALID"
        | "TIMEZONE_LOCKED_ACTIVE_PACT"
        | "TIMEZONE_COOLDOWN_30D";
      error: string;
      availableAt?: string;
    };

/**
 * Prevents timezone-hopping deadline abuse ([H-02]):
 * - Validates IANA timezone format via `Intl.DateTimeFormat`.
 * - Blocks changes during active pacts (`TIMEZONE_LOCKED_ACTIVE_PACT`).
 * - Blocks changes within 30 days of `timezoneChangedAt` (`TIMEZONE_COOLDOWN_30D`).
 */
export function validateTimezoneChange(
  user: Pick<User, "timezone" | "timezoneChangedAt">,
  newTimezone: string,
  hasActivePact: boolean,
  now = new Date()
): TimezoneValidationResult {
  const trimmed = newTimezone.trim();
  if (!isValidIanaTimezone(trimmed)) {
    return {
      ok: false,
      code: "TIMEZONE_INVALID",
      error: "Invalid IANA timezone identifier.",
    };
  }

  if (trimmed === user.timezone) {
    return { ok: true, unchanged: true };
  }

  if (hasActivePact) {
    return {
      ok: false,
      code: "TIMEZONE_LOCKED_ACTIVE_PACT",
      error: "Timezone cannot be changed while participating in an active pact.",
    };
  }

  if (user.timezoneChangedAt) {
    const elapsedMs = now.getTime() - user.timezoneChangedAt.getTime();
    if (elapsedMs < TIMEZONE_COOLDOWN_MS) {
      const availableAt = new Date(
        user.timezoneChangedAt.getTime() + TIMEZONE_COOLDOWN_MS
      ).toISOString();
      return {
        ok: false,
        code: "TIMEZONE_COOLDOWN_30D",
        error: "Timezone can only be changed once every 30 days.",
        availableAt,
      };
    }
  }

  return { ok: true, unchanged: false };
}
