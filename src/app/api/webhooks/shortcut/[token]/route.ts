import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import {
  iosShortcutPayloadSchema,
  normalizeIosShortcutWorkout,
} from "@/lib/integrations/ios-shortcut";
import { checkRateLimit } from "@/lib/rate-limit";
import { ingestExternalWorkout } from "@/lib/workouts-ingest";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "@/app/api/_lib/http";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const { token } = await context.params;
    const cleanToken = token.trim();
    if (!cleanToken || cleanToken.length > 128) {
      return jsonError("INVALID_TOKEN", 404, "Webhook token not found.");
    }

    // Strict rate limit: 20 requests/hour per token+IP.
    const rl = await checkRateLimit(`wh-shortcut:${cleanToken}:${meta.ip}`, 20, 3600);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, iosShortcutPayloadSchema);
    if (!body.ok) return body.response;

    const rows = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.provider, "ios_shortcut"),
          eq(integrations.webhookToken, cleanToken)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return jsonError("INVALID_TOKEN", 404, "Shortcut integration not found.");
    }
    const integration = rows[0];

    const normalized = normalizeIosShortcutWorkout(body.data);
    const ingestResult = await ingestExternalWorkout({
      userId: integration.userId,
      source: "ios_shortcut",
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
