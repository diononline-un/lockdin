import net from "node:net";
import { eq } from "drizzle-orm";
import webpush from "web-push";
import { db } from "../db";
import { pushSubscriptions } from "../db/schema";
import { getConfig } from "./config";

const ALLOWED_EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
]);

const ALLOWED_SUFFIX_HOSTS = [
  ".push.apple.com",
  ".notify.windows.com",
  ".push.services.mozilla.com",
];

/**
 * Validates Web Push subscription URLs strictly against SSRF ([M-01]):
 * - HTTPS only, no credentials, standard port 443 only.
 * - Rejects IP literals, `localhost`, `.local`, `.internal`.
 * - Enforces known Web Push provider hostname allowlist.
 */
export function validatePushEndpoint(endpoint: string): { ok: boolean; error?: string } {
  let parsed: URL;
  try {
    parsed = new URL(endpoint.trim());
  } catch {
    return { ok: false, error: "Invalid push endpoint URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Push endpoint must use HTTPS." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Push endpoint must not include credentials." };
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return { ok: false, error: "Push endpoint must use standard HTTPS port 443." };
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketedHost = rawHost.replace(/^\[|\]$/g, "");

  if (!unbracketedHost) {
    return { ok: false, error: "Push endpoint hostname is missing." };
  }

  if (net.isIP(unbracketedHost) !== 0) {
    return { ok: false, error: "Push endpoint must not be an IP address literal." };
  }

  if (
    unbracketedHost === "localhost" ||
    unbracketedHost.endsWith(".localhost") ||
    unbracketedHost.endsWith(".local") ||
    unbracketedHost.endsWith(".internal")
  ) {
    return { ok: false, error: "Push endpoint hostname is forbidden." };
  }

  const isAllowed =
    ALLOWED_EXACT_HOSTS.has(unbracketedHost) ||
    ALLOWED_SUFFIX_HOSTS.some((suffix) => unbracketedHost.endsWith(suffix));

  if (!isAllowed) {
    return { ok: false, error: "Push endpoint host is not an approved Web Push service." };
  }

  return { ok: true };
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface WebPushDispatchResult {
  sent: number;
  failed: number;
  removed: number;
  skipped: boolean;
}

export async function sendWebPushToUser(
  userId: string,
  payload: WebPushPayload
): Promise<WebPushDispatchResult> {
  const { vapid } = getConfig();
  if (!vapid.publicKey || !vapid.privateKey) {
    return { sent: 0, failed: 0, removed: 0, skipped: true };
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));

  if (subs.length === 0) {
    return { sent: 0, failed: 0, removed: 0, skipped: false };
  }

  let sent = 0;
  let failed = 0;
  let removed = 0;
  const serialized = JSON.stringify(payload);

  for (const sub of subs) {
    // Re-validate endpoint before every outbound call as SSRF defense-in-depth.
    const check = validatePushEndpoint(sub.endpoint);
    if (!check.ok) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
      removed++;
      continue;
    }

    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        serialized,
        { TTL: 3600 }
      );
      sent++;
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        removed++;
      } else {
        failed++;
      }
    }
  }

  return { sent, failed, removed, skipped: false };
}
