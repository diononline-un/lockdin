import { lt, sql } from "drizzle-orm";
import { db } from "../db";
import { rateLimits } from "../db/schema";
import { getConfig } from "./config";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

function sanitizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().slice(0, 64);
  if (!cleaned) return null;
  // Allow IPv4, IPv6, zone-less literals, and simple host chars only.
  if (!/^[a-fA-F0-9.:-]+$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Extracts the client IP safely without blindly trusting spoofable proxy headers ([H-06]).
 * - Trusts `cf-connecting-ip` ONLY when `TRUST_CLOUDFLARE=true`.
 * - Trusts `x-real-ip` or the first hop of `x-forwarded-for` ONLY when `TRUST_PROXY_FIRST_HOP=true`.
 * - Otherwise falls back to `"local"` so untrusted callers cannot spoof rate-limit buckets.
 */
export function getClientIp(request: Request): string {
  const cfg = getConfig();

  if (cfg.trustCloudflare) {
    const cfIp = sanitizeIp(request.headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  if (cfg.trustProxyFirstHop) {
    const realIp = sanitizeIp(request.headers.get("x-real-ip"));
    if (realIp) return realIp;

    const forwardedFor = request.headers.get("x-forwarded-for");
    if (forwardedFor) {
      const firstHop = sanitizeIp(forwardedFor.split(",")[0]);
      if (firstHop) return firstHop;
    }
  }

  return "local";
}

/**
 * Atomic PostgreSQL-backed persistent rate limiter ([H-06]).
 * Survives container restarts and synchronizes across multiple server instances.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const safeLimit = Math.max(1, Math.trunc(limit));
  const safeWindowSeconds = Math.max(1, Math.trunc(windowSeconds));
  const safeKey = key.trim().slice(0, 256);

  if (!safeKey) {
    throw new Error("Rate limit key must be a non-empty string.");
  }

  const nowMs = Date.now();
  const newResetIso = new Date(nowMs + safeWindowSeconds * 1000).toISOString();

  const result = await db.execute<{ count: number | string; reset_at: Date | string }>(sql`
    INSERT INTO rate_limits (key, count, reset_at)
    VALUES (${safeKey}, 1, ${newResetIso}::timestamptz)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN rate_limits.reset_at <= NOW() THEN 1
        ELSE rate_limits.count + 1
      END,
      reset_at = CASE
        WHEN rate_limits.reset_at <= NOW() THEN ${newResetIso}::timestamptz
        ELSE rate_limits.reset_at
      END
    RETURNING count, reset_at
  `);

  const row = result.rows[0];
  const count = Number(row?.count ?? 1);
  const resetAtRaw = row?.reset_at;
  const resetAtMs =
    resetAtRaw instanceof Date
      ? resetAtRaw.getTime()
      : new Date(String(resetAtRaw ?? newResetIso)).getTime();

  const allowed = count <= safeLimit;
  const remaining = Math.max(0, safeLimit - count);
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000));

  return {
    allowed,
    remaining,
    retryAfterSeconds,
  };
}

/**
 * Deletes expired rows from `rate_limits` to keep the table compact.
 */
export async function cleanupExpiredRateLimits(now = new Date()): Promise<number> {
  const deleted = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, now))
    .returning({ key: rateLimits.key });
  return deleted.length;
}
