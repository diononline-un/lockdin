import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { encryptSecret, randomToken } from "@/lib/crypto";
import { testHevyApiKey } from "@/lib/integrations/hevy";
import {
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  parseJsonBody,
} from "../../_lib/http";

const hevyConnectSchema = z.object({
  apiKey: z.string().trim().min(8).max(256),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, hevyConnectSchema);
    if (!body.ok) return body.response;

    const valid = await testHevyApiKey(body.data.apiKey);
    if (!valid) {
      return jsonError("HEVY_INVALID_KEY", 400, "Hevy API key verification failed.");
    }

    const encryptedCredentials = encryptSecret(body.data.apiKey);
    const now = new Date();

    const existing = await db
      .select({ id: integrations.id, webhookToken: integrations.webhookToken })
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, "hevy")))
      .limit(1);

    const webhookToken = existing[0]?.webhookToken ?? randomToken(24);

    await db
      .insert(integrations)
      .values({
        userId: user.id,
        provider: "hevy",
        encryptedCredentials,
        webhookToken,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [integrations.userId, integrations.provider],
        set: {
          encryptedCredentials,
          webhookToken,
          updatedAt: now,
        },
      });

    const baseUrl = getSafeAppBaseUrl(request);
    return NextResponse.json({
      ok: true,
      provider: "hevy",
      webhookToken,
      webhookUrl: `${baseUrl}/api/webhooks/hevy/${webhookToken}`,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    await db
      .delete(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, "hevy")));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
