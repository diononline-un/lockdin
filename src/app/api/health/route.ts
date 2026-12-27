import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  getConfig,
  isCommitmentCashbackEnabled,
  isLimP2pEnabled,
  isPublicShamePhotosEnabled,
} from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const cfg = getConfig();
  const timestamp = new Date().toISOString();

  try {
    await db.execute(sql`SELECT 1`);
    return NextResponse.json({
      ok: true,
      mode: cfg.appMode,
      features: {
        limP2pEnabled: isLimP2pEnabled(),
        commitmentCashbackEnabled: isCommitmentCashbackEnabled(),
        publicShamePhotosEnabled: isPublicShamePhotosEnabled(),
        escrowProvider: cfg.escrowProvider,
      },
      timestamp,
    });
  } catch (err) {
    console.error("[LOCKDIN][HEALTH] DB check failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      {
        ok: false,
        mode: cfg.appMode,
        features: {
          limP2pEnabled: isLimP2pEnabled(),
          commitmentCashbackEnabled: isCommitmentCashbackEnabled(),
          publicShamePhotosEnabled: isPublicShamePhotosEnabled(),
          escrowProvider: cfg.escrowProvider,
        },
        timestamp,
        error: "DB_UNAVAILABLE",
      },
      { status: 503 }
    );
  }
}
