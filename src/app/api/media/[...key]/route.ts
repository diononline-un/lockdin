import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { pactMembers } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import {
  assertSafeStorageKey,
  getHardenedMediaHeaders,
  isValidUuid,
} from "@/lib/media-security";
import { readStorageObject } from "@/lib/storage";
import { handleRouteError, jsonError } from "../../_lib/http";

export const dynamic = "force-dynamic";

function detectContentTypeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ key: string[] }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { key: segments } = await context.params;

    if (!Array.isArray(segments) || segments.length !== 4) {
      return jsonError("INVALID_MEDIA_KEY", 400, "Invalid media storage key.");
    }

    let safeKey: string;
    try {
      safeKey = assertSafeStorageKey(segments.join("/"));
    } catch {
      return jsonError("INVALID_MEDIA_KEY", 400, "Invalid or unsafe media key.");
    }

    const [namespace, pactId, ownerUserId] = safeKey.split("/");
    if (!isValidUuid(pactId) || !isValidUuid(ownerUserId)) {
      return jsonError("INVALID_MEDIA_KEY", 400, "Media key contains invalid identifiers.");
    }

    if (namespace === "workouts") {
      const membership = await db
        .select({ id: pactMembers.id })
        .from(pactMembers)
        .where(
          and(
            eq(pactMembers.pactId, pactId),
            eq(pactMembers.userId, user.id),
            ne(pactMembers.status, "withdrawn")
          )
        )
        .limit(1);

      if (membership.length === 0) {
        return jsonError("FORBIDDEN", 403, "You are not authorized to view this media.");
      }
    } else if (namespace === "mirrors") {
      // Mirror capsule photos are strictly private to their owner.
      if (ownerUserId !== user.id) {
        return jsonError("FORBIDDEN", 403, "You are not authorized to view this mirror photo.");
      }
    } else {
      return jsonError("FORBIDDEN", 403, "Unsupported media namespace.");
    }

    const data = await readStorageObject(safeKey);
    if (!data) {
      return jsonError("NOT_FOUND", 404, "Media object not found.");
    }

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: getHardenedMediaHeaders(detectContentTypeFromKey(safeKey), data.byteLength),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
