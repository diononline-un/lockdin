import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { handleRouteError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const rows = await db
      .select({
        id: integrations.id,
        provider: integrations.provider,
        encryptedCredentials: integrations.encryptedCredentials,
        webhookToken: integrations.webhookToken,
        externalAthleteId: integrations.externalAthleteId,
        lastSyncedAt: integrations.lastSyncedAt,
        createdAt: integrations.createdAt,
        updatedAt: integrations.updatedAt,
      })
      .from(integrations)
      .where(eq(integrations.userId, user.id));

    return NextResponse.json({
      integrations: rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        connected: true,
        hasCredentials: Boolean(row.encryptedCredentials),
        webhookToken: row.webhookToken ?? null,
        externalAthleteId: row.externalAthleteId ?? null,
        lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
