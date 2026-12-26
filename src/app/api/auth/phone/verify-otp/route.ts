import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { consumeOtpCode, requireSessionUser, sanitizeUserForClient } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { normalizePhoneNumber } from "@/lib/sms";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../../_lib/http";

const verifyPhoneOtpSchema = z.object({
  phoneNumber: z.string().trim().min(6).max(32),
  code: z.string().trim().regex(/^\d{6}$/, "Code must be a 6-digit number."),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);

    const rl = await checkRateLimit(`phone-verify:${user.id}:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, verifyPhoneOtpSchema);
    if (!body.ok) return body.response;

    const normalized = normalizePhoneNumber(body.data.phoneNumber);
    if (!normalized) {
      return jsonError("SMS_INVALID_NUMBER", 400, "Invalid phone number format.");
    }

    const consumed = await consumeOtpCode({
      purpose: "phone_verify",
      target: normalized,
      code: body.data.code,
      userId: user.id,
    });

    if (!consumed.ok) {
      return jsonError(
        consumed.error,
        consumed.error === "OTP_LOCKED" ? 429 : 400,
        consumed.error === "OTP_LOCKED"
          ? "Too many invalid attempts. Request a new code."
          : "Invalid or expired verification code."
      );
    }

    if (consumed.userId && consumed.userId !== user.id) {
      return jsonError("OTP_INVALID", 400, "Verification code does not belong to this account.");
    }

    const now = new Date();
    const [updated] = await db
      .update(users)
      .set({
        phoneNumber: normalized,
        phoneVerifiedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({
      ok: true,
      user: sanitizeUserForClient(updated),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
