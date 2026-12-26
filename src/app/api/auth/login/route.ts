import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, sanitizeUserForClient } from "@/lib/auth";
import { normalizeEmailForDedup, sha256Hex, verifyPassword } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
  setLocaleCookie,
} from "../../_lib/http";

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

// Precomputed valid bcrypt hash (cost 12) used to avoid timing differences when account is absent.
const DUMMY_PASSWORD_HASH = "$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const body = await parseJsonBody(request, loginSchema);
    if (!body.ok) return body.response;

    const cleanEmail = body.data.email.trim().toLowerCase();
    const emailBucket = sha256Hex(normalizeEmailForDedup(cleanEmail)).slice(0, 24);
    const rl = await checkRateLimit(`login:${meta.ip}:${emailBucket}`, 15, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);

    const user = rows[0];
    if (!user || user.deletedAt !== null) {
      await verifyPassword(body.data.password, DUMMY_PASSWORD_HASH).catch(() => false);
      return jsonError("INVALID_CREDENTIALS", 401, "Invalid email or password.");
    }

    const valid = await verifyPassword(body.data.password, user.passwordHash);
    if (!valid) {
      return jsonError("INVALID_CREDENTIALS", 401, "Invalid email or password.");
    }

    await createSession(user.id, { userAgent: meta.userAgent, ip: meta.ip });

    const response = NextResponse.json({ user: sanitizeUserForClient(user) });
    setLocaleCookie(response, user.locale);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
