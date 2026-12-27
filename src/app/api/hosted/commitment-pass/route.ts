import { asc, desc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  commitmentCashbackEvents,
  commitmentPasses,
  type CommitmentCashbackEvent,
  type CommitmentTier,
} from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { getConfig, isCommitmentCashbackEnabled } from "@/lib/config";
import {
  COMMITMENT_PASS_TIERS,
  computeCommitmentReserveSummary,
  computeCommitmentTierPricing,
} from "@/lib/engine/commitment-pass";
import { handleRouteError } from "@/app/api/_lib/http";

export const dynamic = "force-dynamic";

const TIER_ORDER: CommitmentTier[] = ["iron", "titanium", "obsidian"];

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const cfg = getConfig();

    const tiers = TIER_ORDER.map((tier) => ({
      ...COMMITMENT_PASS_TIERS[tier],
      ...computeCommitmentTierPricing(tier),
    }));

    const userPasses = await db
      .select()
      .from(commitmentPasses)
      .where(eq(commitmentPasses.userId, user.id))
      .orderBy(desc(commitmentPasses.createdAt));

    const eventsByPassId = new Map<string, CommitmentCashbackEvent[]>();
    if (userPasses.length > 0) {
      const eventRows = await db
        .select()
        .from(commitmentCashbackEvents)
        .where(
          inArray(
            commitmentCashbackEvents.commitmentPassId,
            userPasses.map((p) => p.id)
          )
        )
        .orderBy(
          asc(commitmentCashbackEvents.blockIndex),
          asc(commitmentCashbackEvents.createdAt)
        );

      for (const ev of eventRows) {
        const list = eventsByPassId.get(ev.commitmentPassId) ?? [];
        list.push(ev);
        eventsByPassId.set(ev.commitmentPassId, list);
      }
    }

    return NextResponse.json({
      enabled: isCommitmentCashbackEnabled(),
      serviceFeeCents: cfg.commitmentPassServiceFeeCents,
      tiers,
      passes: userPasses.map((pass) => ({
        ...pass,
        events: eventsByPassId.get(pass.id) ?? [],
      })),
      reserveSummary: computeCommitmentReserveSummary(userPasses),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
