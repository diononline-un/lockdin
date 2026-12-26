import { NextResponse } from "next/server";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { randomToken } from "@/lib/crypto";
import { getSafeAppBaseUrl, handleRouteError } from "../../_lib/http";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const webhookToken = randomToken(24);
    const now = new Date();

    await db
      .insert(integrations)
      .values({
        userId: user.id,
        provider: "ios_shortcut",
        webhookToken,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [integrations.userId, integrations.provider],
        set: {
          webhookToken,
          updatedAt: now,
        },
      });

    const baseUrl = getSafeAppBaseUrl(request);
    return NextResponse.json({
      ok: true,
      provider: "ios_shortcut",
      webhookToken,
      webhookUrl: `${baseUrl}/api/webhooks/shortcut/${webhookToken}`,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
