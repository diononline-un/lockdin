import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { mirrorSnapshots, pactMembers } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isPublicShamePhotosEnabled } from "@/lib/config";
import { isValidUuid } from "@/lib/media-security";
import { deleteStorageObject } from "@/lib/storage";
import { handleRouteError, jsonError, parseJsonBody } from "../../_lib/http";

const patchCapsuleSchema = z.object({
  isPublicShame: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid capsule snapshot ID.");
    }

    const body = await parseJsonBody(request, patchCapsuleSchema);
    if (!body.ok) return body.response;

    const rows = await db
      .select()
      .from(mirrorSnapshots)
      .where(eq(mirrorSnapshots.id, id))
      .limit(1);

    if (rows.length === 0) {
      return jsonError("NOT_FOUND", 404, "Mirror snapshot not found.");
    }
    const snapshot = rows[0];

    if (snapshot.userId !== user.id) {
      return jsonError("FORBIDDEN", 403, "You can only update your own mirror snapshots.");
    }

    // CRITICAL [H-04]: Gate public shame opt-in strictly behind global flag + 18+ + Art. 9 + account opt-in.
    if (body.data.isPublicShame) {
      if (!isPublicShamePhotosEnabled()) {
        return jsonError(
          "SHAME_PHOTOS_DISABLED",
          403,
          "Public Wall of Shame photos are disabled on this deployment."
        );
      }
      if (!user.age18ConfirmedAt) {
        return jsonError("AGE_18_REQUIRED", 403, "Age 18+ confirmation is required.");
      }
      if (!user.art9ConsentAt || user.art9ConsentRevokedAt !== null) {
        return jsonError(
          "ART9_CONSENT_REQUIRED",
          403,
          "Active GDPR Art. 9 consent is required."
        );
      }
      if (!user.publicShamePhotosOptIn) {
        return jsonError(
          "SHAME_PHOTOS_OPT_IN_REQUIRED",
          403,
          "Enable public shame photos in your account settings first."
        );
      }
      if (snapshot.moderationStatus !== "ok") {
        return jsonError(
          "MODERATION_BLOCKED",
          409,
          "Reported or removed snapshots cannot be made public."
        );
      }
    }

    const whereClause = body.data.isPublicShame
      ? and(
          eq(mirrorSnapshots.id, id),
          eq(mirrorSnapshots.userId, user.id),
          eq(mirrorSnapshots.moderationStatus, "ok")
        )
      : and(eq(mirrorSnapshots.id, id), eq(mirrorSnapshots.userId, user.id));

    const [updated] = await db
      .update(mirrorSnapshots)
      .set({ isPublicShame: body.data.isPublicShame, updatedAt: new Date() })
      .where(whereClause)
      .returning();

    if (!updated) {
      if (body.data.isPublicShame) {
        return jsonError(
          "MODERATION_BLOCKED",
          409,
          "Reported or removed snapshots cannot be made public."
        );
      }
      return jsonError("NOT_FOUND", 404, "Mirror snapshot not found.");
    }

    return NextResponse.json({ ok: true, snapshot: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid capsule snapshot ID.");
    }

    const rows = await db
      .select()
      .from(mirrorSnapshots)
      .where(eq(mirrorSnapshots.id, id))
      .limit(1);

    if (rows.length === 0) {
      return jsonError("NOT_FOUND", 404, "Mirror snapshot not found.");
    }
    const snapshot = rows[0];

    if (snapshot.userId !== user.id) {
      return jsonError("FORBIDDEN", 403, "You can only delete your own mirror snapshots.");
    }

    const deleted = await db.transaction(async (tx) => {
      const [removed] = await tx
        .delete(mirrorSnapshots)
        .where(and(eq(mirrorSnapshots.id, id), eq(mirrorSnapshots.userId, user.id)))
        .returning();

      if (!removed) return null;

      if (removed.monthNumber === 0) {
        await tx
          .update(pactMembers)
          .set({ day1MirrorUploaded: false })
          .where(
            and(
              eq(pactMembers.pactId, removed.pactId),
              eq(pactMembers.userId, user.id)
            )
          );
      }

      return removed;
    });

    if (deleted) {
      await deleteStorageObject(deleted.storageKey).catch(() => {});
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
