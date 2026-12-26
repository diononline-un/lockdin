import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { fetchHevyWorkouts, normalizeHevyWorkout } from "@/lib/integrations/hevy";
import { checkRateLimit } from "@/lib/rate-limit";
import { ingestExternalWorkout } from "@/lib/workouts-ingest";
import { handleRouteError, jsonError, rateLimitResponse } from "../../../_lib/http";

export async function POST(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const rl = await checkRateLimit(`hevy-sync:${user.id}`, 10, 300);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rows = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, "hevy")))
      .limit(1);

    if (rows.length === 0 || !rows[0].encryptedCredentials) {
      return jsonError("HEVY_NOT_CONNECTED", 404, "Hevy integration is not connected.");
    }

    const apiKey = decryptSecret(rows[0].encryptedCredentials);
    const rawWorkouts = await fetchHevyWorkouts(apiKey, 1, 10);

    let inserted = 0;
    let merged = 0;
    let skipped = 0;

    for (const raw of rawWorkouts) {
      const normalized = normalizeHevyWorkout(raw);
      const outcome = await ingestExternalWorkout({
        userId: user.id,
        source: "hevy",
        normalized,
      });
      if (outcome.ok) {
        inserted += outcome.inserted;
        merged += outcome.merged;
        skipped += outcome.skipped;
      } else {
        skipped++;
      }
    }

    await db
      .update(integrations)
      .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(eq(integrations.id, rows[0].id));

    return NextResponse.json({
      ok: true,
      fetched: rawWorkouts.length,
      inserted,
      merged,
      skipped,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
