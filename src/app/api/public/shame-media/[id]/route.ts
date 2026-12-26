import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { mirrorSnapshots, users } from "@/db/schema";
import { isPublicShamePhotosEnabled } from "@/lib/config";
import { getHardenedMediaHeaders, isValidUuid } from "@/lib/media-security";
import { readStorageObject } from "@/lib/storage";
import { handleRouteError, jsonError } from "../../../_lib/http";

export const dynamic = "force-dynamic";

/**
 * Public Wall of Shame media endpoint ([H-04]):
 * Enforces ALL 6 consent/feature/moderation gates before returning image bytes with `no-store`.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError("INVALID_ID", 400, "Invalid media ID.");
    }

    if (!isPublicShamePhotosEnabled()) {
      return jsonError(
        "SHAME_PHOTOS_DISABLED",
        403,
        "Public Wall of Shame photos are disabled on this deployment."
      );
    }

    const rows = await db
      .select({
        snapshot: mirrorSnapshots,
        owner: {
          deletedAt: users.deletedAt,
          age18ConfirmedAt: users.age18ConfirmedAt,
          art9ConsentAt: users.art9ConsentAt,
          art9ConsentRevokedAt: users.art9ConsentRevokedAt,
          publicShameOptIn: users.publicShameOptIn,
          publicShamePhotosOptIn: users.publicShamePhotosOptIn,
        },
      })
      .from(mirrorSnapshots)
      .innerJoin(users, eq(mirrorSnapshots.userId, users.id))
      .where(eq(mirrorSnapshots.id, id))
      .limit(1);

    if (rows.length === 0) {
      return jsonError("NOT_FOUND", 404, "Public photo not found.");
    }

    const { snapshot, owner } = rows[0];
    const isEligible =
      snapshot.isPublicShame === true &&
      snapshot.moderationStatus === "ok" &&
      owner.deletedAt === null &&
      owner.age18ConfirmedAt !== null &&
      owner.art9ConsentAt !== null &&
      owner.art9ConsentRevokedAt === null &&
      owner.publicShameOptIn === true &&
      owner.publicShamePhotosOptIn === true;

    if (!isEligible) {
      return jsonError("NOT_FOUND", 404, "Public photo is not available.");
    }

    const data = await readStorageObject(snapshot.storageKey);
    if (!data) {
      return jsonError("NOT_FOUND", 404, "Public photo file not found.");
    }

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: getHardenedMediaHeaders("image/webp", data.byteLength),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
