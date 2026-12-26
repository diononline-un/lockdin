import { NextResponse } from "next/server";
import { z } from "zod";
import { issueOtpCode, requireSessionUser } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { normalizePhoneNumber, sendSms } from "@/lib/sms";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../../_lib/http";

const sendPhoneOtpSchema = z.object({
  phoneNumber: z.string().trim().min(6).max(32),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const meta = getRequestMeta(request);

    const rl = await checkRateLimit(`phone-otp:${user.id}:${meta.ip}`, 5, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, sendPhoneOtpSchema);
    if (!body.ok) return body.response;

    const normalized = normalizePhoneNumber(body.data.phoneNumber);
    if (!normalized) {
      return jsonError(
        "SMS_INVALID_NUMBER",
        400,
        "Please provide a valid international phone number (e.g. +491701234567)."
      );
    }

    const otp = await issueOtpCode({
      userId: user.id,
      purpose: "phone_verify",
      target: normalized,
      ttlMinutes: 10,
    });

    const smsResult = await sendSms({
      userId: user.id,
      toNumber: normalized,
      purpose: "otp",
      message:
        user.locale === "de"
          ? `LOCKDIN Bestätigungscode: ${otp.code} (10 Min. gültig).`
          : `LOCKDIN verification code: ${otp.code} (valid for 10 min).`,
    });

    if (!smsResult.ok) {
      const status =
        smsResult.error === "SMS_PREFIX_NOT_ALLOWED" || smsResult.error === "SMS_INVALID_NUMBER"
          ? 400
          : smsResult.error === "SMS_GLOBAL_LIMIT" ||
              smsResult.error === "SMS_PHONE_LIMIT" ||
              smsResult.error === "SMS_USER_LIMIT"
            ? 429
            : 502;
      return jsonError(smsResult.error ?? "SMS_PROVIDER_ERROR", status, "Failed to send SMS code.");
    }

    // CRITICAL [K-06]: NEVER return devCode in production.
    return NextResponse.json({
      ok: true,
      expiresAt: otp.expiresAt.toISOString(),
      ...(process.env.NODE_ENV !== "production" ? { devCode: otp.code } : {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
