import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { fetchHevyWorkoutById, normalizeHevyWorkout } from "@/lib/integrations/hevy";
import { checkRateLimit } from "@/lib/rate-limit";
import { ingestExternalWorkout } from "@/lib/workouts-ingest";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "@/app/api/_lib/http";

const hevyWebhookSchema = z
  .object({
    id: z.string().min(1).max(160).optional(),
    workoutId: z.string().min(1).max(160).optional(),
    workout_id: z.string().min(1).max(160).optional(),
    payload: z
      .object({
        workoutId: z.string().min(1).max(160).optional(),
        workout_id: z.string().min(1).max(160).optional(),
        id: z.string().min(1).max(160).optional(),
      })
      .passthrough()
      .optional(),
    data: z
      .object({
        id: z.string().min(1).max(160).optional(),
        workoutId: z.string().min(1).max(160).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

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

    const rl = await checkRateLimit(`wh-hevy:${cleanToken}:${meta.ip}`, 60, 60);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, hevyWebhookSchema);
    if (!body.ok) return body.response;

    const workoutId =
      body.data.workoutId ??
      body.data.workout_id ??
      body.data.payload?.workoutId ??
      body.data.payload?.workout_id ??
      body.data.payload?.id ??
      body.data.data?.workoutId ??
      body.data.data?.id ??
      body.data.id;

    if (!workoutId) {
      return jsonError("MISSING_WORKOUT_ID", 400, "Webhook payload must include a workout ID.");
    }

    const rows = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.provider, "hevy"), eq(integrations.webhookToken, cleanToken)))
      .limit(1);

    if (rows.length === 0 || !rows[0].encryptedCredentials) {
      return jsonError("INVALID_TOKEN", 404, "Webhook integration not found.");
    }
    const integration = rows[0];

    // CRITICAL [H-02]: Always fetch & verify the workout server-side via Hevy API (never skipVerify).
    const apiKey = decryptSecret(integration.encryptedCredentials as string);
    const rawWorkout = await fetchHevyWorkoutById(apiKey, workoutId);
    if (!rawWorkout) {
      return jsonError("WORKOUT_NOT_FOUND", 404, "Workout could not be verified via Hevy API.");
    }

    const normalized = normalizeHevyWorkout(rawWorkout);
    const ingestResult = await ingestExternalWorkout({
      userId: integration.userId,
      source: "hevy",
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
