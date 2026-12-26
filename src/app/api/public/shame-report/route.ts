import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { mirrorSnapshots, shameReports } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../_lib/http";

const shameReportSchema = z.object({
  snapshotId: z.string().uuid(),
  reason: z.string().trim().min(3, "Please provide a brief reason.").max(500),
});

/**
 * Notice-and-Action report endpoint ([H-04], EU DSA Art. 16):
 * Immediately transitions `moderationStatus` to `"reported"` on the very first report
 * so the photo is instantly auto-hidden from the public Wall of Shame.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`shame-report:${meta.ip}`, 10, 3600);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, shameReportSchema);
    if (!body.ok) return body.response;

    const sessionUser = await getSessionUser();
    const now = new Date();

    const result = await db.transaction(async (tx) => {
      const snapRows = await tx
        .select({
          id: mirrorSnapshots.id,
          moderationStatus: mirrorSnapshots.moderationStatus,
        })
        .from(mirrorSnapshots)
        .where(eq(mirrorSnapshots.id, body.data.snapshotId))
        .for("update")
        .limit(1);

      if (snapRows.length === 0) {
        return { error: "NOT_FOUND" as const, status: 404, message: "Snapshot not found." };
      }

      const [report] = await tx
        .insert(shameReports)
        .values({
          snapshotId: body.data.snapshotId,
          reporterUserId: sessionUser?.id ?? null,
          reporterIpHash: meta.ipHash,
          reason: body.data.reason,
        })
        .returning({ id: shameReports.id });

      const nextStatus =
        snapRows[0].moderationStatus === "removed" ? "removed" : "reported";

      await tx
        .update(mirrorSnapshots)
        .set({
          moderationStatus: nextStatus,
          updatedAt: now,
        })
        .where(eq(mirrorSnapshots.id, body.data.snapshotId));

      return { ok: true as const, reportId: report.id, moderationStatus: nextStatus };
    });

    if ("error" in result && result.error) {
      return jsonError(result.error, result.status, result.message);
    }

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
