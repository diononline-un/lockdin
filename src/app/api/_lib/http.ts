import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { pactMembers, pacts } from "@/db/schema";
import { UnauthorizedError } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { getClientIp } from "@/lib/rate-limit";

export const TERMS_VERSION = "2026-01";
export const GROUP_PASS_MAX_GUESTS = 8;
export const LOCALE_COOKIE_NAME = "lockdin_locale";
export const STRAVA_STATE_COOKIE_NAME = "lockdin_strava_state";

export function jsonError(
  error: string,
  status: number,
  message?: string,
  extra?: Record<string, unknown>
): NextResponse {
  return NextResponse.json(
    {
      error,
      ...(message ? { message } : {}),
      ...(extra ?? {}),
    },
    { status }
  );
}

export function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  const res = jsonError(
    "RATE_LIMITED",
    429,
    `Too many requests. Retry in ${retryAfterSeconds}s.`,
    { retryAfterSeconds }
  );
  res.headers.set("Retry-After", String(Math.max(1, retryAfterSeconds)));
  return res;
}

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: jsonError("INVALID_JSON", 400, "Request body must be valid JSON."),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid request payload.",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400 }
      ),
    };
  }

  return { ok: true, data: parsed.data };
}

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError) {
    return jsonError(err.code, err.status, err.message);
  }
  if (err instanceof z.ZodError) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: err.issues[0]?.message ?? "Validation failed.",
        issues: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }
  if (isPgUniqueViolation(err)) {
    return jsonError("CONFLICT", 409, "Resource already exists.");
  }
  console.error("[LOCKDIN][API] Unhandled route error:", err instanceof Error ? err.message : err);
  return jsonError("INTERNAL_ERROR", 500, "An unexpected error occurred.");
}

export function computeAvatarInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return "??";
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getRequestMeta(request: Request): {
  ip: string;
  ipHash: string;
  userAgent: string | null;
} {
  const ip = getClientIp(request);
  return {
    ip,
    ipHash: sha256Hex(ip),
    userAgent: request.headers.get("user-agent"),
  };
}

export async function hasUserActivePact(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: pactMembers.id })
    .from(pactMembers)
    .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
    .where(
      and(
        eq(pactMembers.userId, userId),
        eq(pacts.status, "active"),
        inArray(pactMembers.status, ["active", "signed"])
      )
    )
    .limit(1);
  return rows.length > 0;
}

export function getLocalDateInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function setLocaleCookie(response: NextResponse, locale: "en" | "de"): void {
  response.cookies.set(LOCALE_COOKIE_NAME, locale, {
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export function getSafeAppBaseUrl(request: Request): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      // Fallback to request origin
    }
  }
  return new URL(request.url).origin;
}
