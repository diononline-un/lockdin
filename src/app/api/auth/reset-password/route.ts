import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { consumeOtpCode, revokeAllSessions } from "@/lib/auth";
import { hashPassword, normalizeEmailForDedup, sha256Hex } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../_lib/http";

const resetPasswordSchema = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Code must be a 6-digit number."),
  newPassword: z.string().min(8, "New password must be at least 8 characters.").max(200),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const body = await parseJsonBody(request, resetPasswordSchema);
    if (!body.ok) return body.response;

    const cleanEmail = body.data.email.trim().toLowerCase();
    const emailBucket = sha256Hex(normalizeEmailForDedup(cleanEmail)).slice(0, 24);
    const rl = await checkRateLimit(`reset-pw:${meta.ip}:${emailBucket}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const consumed = await consumeOtpCode({
      purpose: "password_reset",
      target: cleanEmail,
      code: body.data.code,
    });

    if (!consumed.ok) {
      return jsonError(
        consumed.error,
        consumed.error === "OTP_LOCKED" ? 429 : 400,
        consumed.error === "OTP_LOCKED"
          ? "Too many invalid attempts. Request a new reset code."
          : "Invalid or expired reset code."
      );
    }

    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, cleanEmail), isNull(users.deletedAt)))
      .limit(1);

    if (userRows.length === 0) {
      return jsonError("OTP_INVALID", 400, "Invalid or expired reset code.");
    }

    const userId = userRows[0].id;
    const newHash = await hashPassword(body.data.newPassword);

    await db
      .update(users)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(eq(users.id, userId));

    await revokeAllSessions(userId);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
