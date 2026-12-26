import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { mirrorSnapshots, users } from "@/db/schema";
import { requireSessionUser, sanitizeUserForClient } from "@/lib/auth";
import { handleRouteError, parseJsonBody } from "../../_lib/http";

const art9Schema = z.object({
  consent: z.boolean(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, art9Schema);
    if (!body.ok) return body.response;

    const now = new Date();

    const updatedUser = await db.transaction(async (tx) => {
      if (body.data.consent) {
        const [u] = await tx
          .update(users)
          .set({
            art9ConsentAt: now,
            art9ConsentRevokedAt: null,
            updatedAt: now,
          })
          .where(eq(users.id, user.id))
          .returning();
        return u;
      }

      // Revoking Art. 9 consent immediately disables all health/biometric features
      // and hides every mirror snapshot from the public Wall of Shame.
      const [u] = await tx
        .update(users)
        .set({
          art9ConsentRevokedAt: now,
          publicShamePhotosOptIn: false,
          cycleRecoveryOptIn: false,
          updatedAt: now,
        })
        .where(eq(users.id, user.id))
        .returning();

      await tx
        .update(mirrorSnapshots)
        .set({ isPublicShame: false, updatedAt: now })
        .where(and(eq(mirrorSnapshots.userId, user.id), eq(mirrorSnapshots.isPublicShame, true)));

      return u;
    });

    return NextResponse.json({
      ok: true,
      consent: body.data.consent,
      user: sanitizeUserForClient(updatedUser),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
