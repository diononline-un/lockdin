import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { issueOtpCode } from "@/lib/auth";
import { normalizeEmailForDedup, sha256Hex } from "@/lib/crypto";
import { sendPasswordResetEmail } from "@/lib/email";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  parseJsonBody,
  rateLimitResponse,
} from "../../_lib/http";

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(254),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const body = await parseJsonBody(request, forgotPasswordSchema);
    if (!body.ok) return body.response;

    const cleanEmail = body.data.email.trim().toLowerCase();
    const emailBucket = sha256Hex(normalizeEmailForDedup(cleanEmail)).slice(0, 24);
    const rl = await checkRateLimit(`forgot-pw:${meta.ip}:${emailBucket}`, 5, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.email, cleanEmail), isNull(users.deletedAt)))
      .limit(1);

    let devCode: string | undefined;
    if (rows.length > 0) {
      const user = rows[0];
      const otp = await issueOtpCode({
        userId: user.id,
        purpose: "password_reset",
        target: cleanEmail,
        ttlMinutes: 10,
      });

      await sendPasswordResetEmail({
        userId: user.id,
        toEmail: user.email,
        locale: user.locale,
        code: otp.code,
        ttlMinutes: 10,
      });

      // CRITICAL [K-06]: NEVER expose OTP devCode in production.
      if (process.env.NODE_ENV !== "production") {
        devCode = otp.code;
      }
    }

    return NextResponse.json({
      ok: true,
      ...(process.env.NODE_ENV !== "production" && devCode ? { devCode } : {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
