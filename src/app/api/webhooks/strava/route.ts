import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { decryptSecret, encryptSecret, timingSafeCompare } from "@/lib/crypto";
import {
  fetchStravaActivity,
  normalizeStravaActivity,
  refreshStravaToken,
} from "@/lib/integrations/strava";
import { checkRateLimit } from "@/lib/rate-limit";
import { ingestExternalWorkout } from "@/lib/workouts-ingest";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const stravaEventSchema = z
  .object({
    object_type: z.string(),
    object_id: z.union([z.number(), z.string()]),
    aspect_type: z.string(),
    owner_id: z.union([z.number(), z.string()]),
    subscription_id: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough();

interface StoredStravaCreds {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export async function GET(request: Request): Promise<NextResponse> {
  const { strava } = getConfig();
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const verifyToken = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";

  if (
    mode !== "subscribe" ||
    !strava.webhookVerifyToken ||
    !timingSafeCompare(verifyToken, strava.webhookVerifyToken)
  ) {
    return jsonError("INVALID_VERIFY_TOKEN", 403, "Invalid Strava webhook verify token.");
  }

  return NextResponse.json({ "hub.challenge": challenge });
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`wh-strava:${meta.ip}`, 120, 60);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, stravaEventSchema);
    if (!body.ok) return body.response;

    // CRITICAL [M-01, RT-M07]: Validate subscription_id when configured via getConfig().
    const expectedSubId = getConfig().strava.webhookSubscriptionId;
    if (expectedSubId) {
      const receivedSubId =
        body.data.subscription_id != null ? String(body.data.subscription_id) : "";
      if (!receivedSubId || !timingSafeCompare(receivedSubId, expectedSubId)) {
        return jsonError("INVALID_SUBSCRIPTION_ID", 403, "Invalid Strava subscription_id.");
      }
    }

    if (
      body.data.object_type !== "activity" ||
      (body.data.aspect_type !== "create" && body.data.aspect_type !== "update")
    ) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const athleteId = String(body.data.owner_id);
    const rows = await db
      .select({ id: integrations.id, userId: integrations.userId })
      .from(integrations)
      .where(
        and(
          eq(integrations.provider, "strava"),
          eq(integrations.externalAthleteId, athleteId)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    const integration = rows[0];

    // Lock integrations row FOR UPDATE during token refresh to prevent concurrent rotation races ([RT-M07]).
    const creds = await db.transaction(async (tx) => {
      const lockedRows = await tx
        .select()
        .from(integrations)
        .where(eq(integrations.id, integration.id))
        .for("update")
        .limit(1);

      if (lockedRows.length === 0 || !lockedRows[0].encryptedCredentials) {
        return null;
      }

      let currentCreds = JSON.parse(
        decryptSecret(lockedRows[0].encryptedCredentials)
      ) as StoredStravaCreds;

      const nowSec = Math.floor(Date.now() / 1000);
      if (currentCreds.expiresAt <= nowSec + 60) {
        const refreshed = await refreshStravaToken(currentCreds.refreshToken);
        currentCreds = {
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token,
          expiresAt: refreshed.expires_at,
        };
        await tx
          .update(integrations)
          .set({
            encryptedCredentials: encryptSecret(JSON.stringify(currentCreds)),
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, integration.id));
      }

      return currentCreds;
    });

    if (!creds) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const activity = await fetchStravaActivity(creds.accessToken, body.data.object_id);
    if (!activity) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const normalized = normalizeStravaActivity(activity);
    const ingestResult = await ingestExternalWorkout({
      userId: integration.userId,
      source: "strava",
      normalized,
    });

    await db
      .update(integrations)
      .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(eq(integrations.id, integration.id));

    return NextResponse.json({ ok: true, ingest: ingestResult });
  } catch (err) {
    return handleRouteError(err);
  }
}
