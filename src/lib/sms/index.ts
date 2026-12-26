import { and, count, eq, gte, ne } from "drizzle-orm";
import { db } from "../../db";
import { smsLogs, type SmsPurpose } from "../../db/schema";
import { getConfig, isDevEnvironment } from "../config";
import { sha256Hex } from "../crypto";

const MAX_SMS_PER_USER_24H = 5;
const MAX_SMS_PER_PHONE_24H = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SendSmsInput {
  userId?: string | null;
  toNumber: string;
  purpose: SmsPurpose;
  message: string;
}

export interface SendSmsResult {
  ok: boolean;
  status: "sent" | "logged_mock" | "blocked" | "failed";
  provider: string;
  error?:
    | "SMS_INVALID_NUMBER"
    | "SMS_PREFIX_NOT_ALLOWED"
    | "SMS_GLOBAL_LIMIT"
    | "SMS_PHONE_LIMIT"
    | "SMS_USER_LIMIT"
    | "SMS_PROVIDER_ERROR";
  providerMessageId?: string | null;
}

export function normalizePhoneNumber(raw: string): string | null {
  const trimmed = raw.trim();
  const normalized = trimmed.startsWith("+")
    ? `+${trimmed.slice(1).replace(/\D/g, "")}`
    : `+${trimmed.replace(/\D/g, "")}`;
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

/**
 * Dispatches transactional SMS via `mock`, `twilio`, or `seven` ([H-06]).
 * Enforces country prefix allowlist, 24h global cap, 24h per-user cap (max 5),
 * and 24h per-phone cap (max 5 using `toNumberHash` surviving Art. 17 erasure).
 */
export async function sendSms(input: SendSmsInput): Promise<SendSmsResult> {
  const cfg = getConfig();
  const normalized = normalizePhoneNumber(input.toNumber);

  if (!normalized) {
    return {
      ok: false,
      status: "blocked",
      provider: cfg.smsProvider,
      error: "SMS_INVALID_NUMBER",
    };
  }

  const toNumberHash = sha256Hex(normalized);
  const allowedPrefix = cfg.sms.allowedPrefixes.some((prefix) =>
    normalized.startsWith(prefix)
  );

  if (!allowedPrefix) {
    await db.insert(smsLogs).values({
      userId: input.userId ?? null,
      toNumber: "[redacted]",
      toNumberHash,
      purpose: input.purpose,
      provider: cfg.smsProvider,
      status: "blocked",
    });
    return {
      ok: false,
      status: "blocked",
      provider: cfg.smsProvider,
      error: "SMS_PREFIX_NOT_ALLOWED",
    };
  }

  const since24h = new Date(Date.now() - DAY_MS);

  const [globalCountRow] = await db
    .select({ total: count() })
    .from(smsLogs)
    .where(and(gte(smsLogs.createdAt, since24h), ne(smsLogs.status, "blocked")));

  if (Number(globalCountRow?.total ?? 0) >= cfg.sms.dailyGlobalLimit) {
    return {
      ok: false,
      status: "blocked",
      provider: cfg.smsProvider,
      error: "SMS_GLOBAL_LIMIT",
    };
  }

  const [phoneCountRow] = await db
    .select({ total: count() })
    .from(smsLogs)
    .where(
      and(
        eq(smsLogs.toNumberHash, toNumberHash),
        gte(smsLogs.createdAt, since24h),
        ne(smsLogs.status, "blocked")
      )
    );

  if (Number(phoneCountRow?.total ?? 0) >= MAX_SMS_PER_PHONE_24H) {
    return {
      ok: false,
      status: "blocked",
      provider: cfg.smsProvider,
      error: "SMS_PHONE_LIMIT",
    };
  }

  if (input.userId) {
    const [userCountRow] = await db
      .select({ total: count() })
      .from(smsLogs)
      .where(
        and(
          eq(smsLogs.userId, input.userId),
          gte(smsLogs.createdAt, since24h),
          ne(smsLogs.status, "blocked")
        )
      );

    if (Number(userCountRow?.total ?? 0) >= MAX_SMS_PER_USER_24H) {
      return {
        ok: false,
        status: "blocked",
        provider: cfg.smsProvider,
        error: "SMS_USER_LIMIT",
      };
    }
  }

  let status: "sent" | "logged_mock" | "failed" = "failed";
  let providerMessageId: string | null = null;

  try {
    if (cfg.smsProvider === "mock") {
      if (isDevEnvironment()) {
        console.info(
          `[LOCKDIN][SMS:mock] toHash=${toNumberHash.slice(0, 12)} purpose=${input.purpose}`
        );
      }
      status = "logged_mock";
      providerMessageId = `mock_${Date.now()}`;
    } else if (cfg.smsProvider === "twilio") {
      const { twilioAccountSid, twilioAuthToken, twilioFromNumber } = cfg.sms;
      if (!twilioAccountSid || !twilioAuthToken || !twilioFromNumber) {
        throw new Error("Twilio SMS credentials are incomplete.");
      }
      const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
        twilioAccountSid
      )}/Messages.json`;
      const body = new URLSearchParams({
        To: normalized,
        From: twilioFromNumber,
        Body: input.message,
      });
      const authHeader = Buffer.from(`${twilioAccountSid}:${twilioAuthToken}`).toString("base64");
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`Twilio error ${res.status}: ${errBody.slice(0, 200)}`);
      }
      const json = (await res.json()) as { sid?: string };
      providerMessageId = typeof json.sid === "string" ? json.sid : null;
      status = "sent";
    } else if (cfg.smsProvider === "seven") {
      if (!cfg.sms.sevenApiKey) {
        throw new Error("SEVEN_API_KEY is not configured.");
      }
      const res = await fetch("https://gateway.seven.io/api/sms", {
        method: "POST",
        headers: {
          "X-Api-Key": cfg.sms.sevenApiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          to: normalized,
          from: cfg.sms.senderId,
          text: input.message,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`seven.io error ${res.status}: ${errBody.slice(0, 200)}`);
      }
      const json = (await res.json()) as { messages?: Array<{ id?: string | number }> };
      const firstId = json.messages?.[0]?.id;
      providerMessageId = firstId != null ? String(firstId) : null;
      status = "sent";
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "SMS send error";
    console.error(`[LOCKDIN][SMS:${cfg.smsProvider}] failed purpose=${input.purpose}: ${msg}`);
    status = "failed";
  }

  await db.insert(smsLogs).values({
    userId: input.userId ?? null,
    toNumber: normalized,
    toNumberHash,
    purpose: input.purpose,
    provider: cfg.smsProvider,
    status,
    providerMessageId,
  });

  if (status === "failed") {
    return {
      ok: false,
      status: "failed",
      provider: cfg.smsProvider,
      error: "SMS_PROVIDER_ERROR",
    };
  }

  return {
    ok: true,
    status,
    provider: cfg.smsProvider,
    providerMessageId,
  };
}
