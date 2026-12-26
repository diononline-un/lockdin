import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { mirrorSnapshots, pactMembers, type CheckpointType } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isValidUuid } from "@/lib/media-security";
import {
  buildMirrorPhotoKey,
  deleteStorageObject,
  processAndStripImage,
  saveStorageObject,
} from "@/lib/storage";
import { handleRouteError, jsonError } from "../../../_lib/http";

export const dynamic = "force-dynamic";

function resolveCheckpointType(monthNumber: number): CheckpointType {
  if (monthNumber === 0) return "day_1";
  if (monthNumber === 99) return "day_end";
  return "monthly";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const memberRows = await db
      .select({ id: pactMembers.id })
      .from(pactMembers)
      .where(and(eq(pactMembers.pactId, pactId), eq(pactMembers.userId, user.id)))
      .limit(1);

    if (memberRows.length === 0) {
      return jsonError("FORBIDDEN", 403, "You are not a member of this pact.");
    }

    const snapshots = await db
      .select({
        id: mirrorSnapshots.id,
        pactId: mirrorSnapshots.pactId,
        userId: mirrorSnapshots.userId,
        checkpointType: mirrorSnapshots.checkpointType,
        monthNumber: mirrorSnapshots.monthNumber,
        storageKey: mirrorSnapshots.storageKey,
        sha256: mirrorSnapshots.sha256,
        isPublicShame: mirrorSnapshots.isPublicShame,
        moderationStatus: mirrorSnapshots.moderationStatus,
        createdAt: mirrorSnapshots.createdAt,
        updatedAt: mirrorSnapshots.updatedAt,
      })
      .from(mirrorSnapshots)
      .where(and(eq(mirrorSnapshots.pactId, pactId), eq(mirrorSnapshots.userId, user.id)))
      .orderBy(asc(mirrorSnapshots.monthNumber));

    return NextResponse.json({
      snapshots: snapshots.map((s) => ({
        ...s,
        mediaUrl: `/api/media/${s.storageKey}`,
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  let savedStorageKey: string | null = null;
  try {
    const user = await requireSessionUser();
    const { id: pactId } = await context.params;
    if (!isValidUuid(pactId)) {
      return jsonError("INVALID_ID", 400, "Invalid pact ID.");
    }

    const memberRows = await db
      .select()
      .from(pactMembers)
      .where(and(eq(pactMembers.pactId, pactId), eq(pactMembers.userId, user.id)))
      .limit(1);

    if (memberRows.length === 0 || memberRows[0].status === "withdrawn") {
      return jsonError("FORBIDDEN", 403, "You are not an active member of this pact.");
    }

    const MAX_UPLOAD_BYTES = 15_000_000;
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
        return jsonError("PAYLOAD_TOO_LARGE", 413, "Upload payload exceeds the 15 MB limit.");
      }
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return jsonError(
        "MULTIPART_REQUIRED",
        400,
        "Mirror capsule uploads must use multipart/form-data."
      );
    }

    const formData = await request.formData();
    const fileEntry = formData.get("photo") ?? formData.get("file");
    if (!(fileEntry instanceof File) || fileEntry.size === 0) {
      return jsonError("PHOTO_REQUIRED", 400, "Please upload an image file.");
    }
    if (fileEntry.size > MAX_UPLOAD_BYTES) {
      return jsonError("PAYLOAD_TOO_LARGE", 413, "Photo file exceeds the 15 MB limit.");
    }

    const monthRaw = formData.get("monthNumber");
    const monthNumber = monthRaw !== null ? Number(String(monthRaw)) : 0;
    if (!Number.isInteger(monthNumber) || monthNumber < 0 || monthNumber > 99) {
      return jsonError("INVALID_MONTH_NUMBER", 400, "monthNumber must be an integer between 0 and 99.");
    }

    const checkpointType = resolveCheckpointType(monthNumber);
    const rawBuffer = Buffer.from(await fileEntry.arrayBuffer());

    let processed;
    try {
      processed = await processAndStripImage(rawBuffer);
    } catch (err) {
      return jsonError(
        "INVALID_IMAGE",
        400,
        err instanceof Error ? err.message : "Failed to process image."
      );
    }

    const fileId = crypto.randomUUID();
    const newKey = buildMirrorPhotoKey(pactId, user.id, monthNumber, fileId, processed.extension);
    await saveStorageObject(newKey, processed.buffer, processed.mimeType);
    savedStorageKey = newKey;

    const now = new Date();
    const { snapshot, previousStorageKey } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(mirrorSnapshots)
        .where(
          and(
            eq(mirrorSnapshots.pactId, pactId),
            eq(mirrorSnapshots.userId, user.id),
            eq(mirrorSnapshots.monthNumber, monthNumber)
          )
        )
        .for("update")
        .limit(1);

      const oldKey = existingRows[0]?.storageKey ?? null;

      // CRITICAL [H-04]: Always reset isPublicShame=false and moderationStatus="ok" on overwrite.
      const [upserted] = await tx
        .insert(mirrorSnapshots)
        .values({
          pactId,
          userId: user.id,
          checkpointType,
          monthNumber,
          storageKey: newKey,
          sha256: processed.sha256,
          isPublicShame: false,
          moderationStatus: "ok",
        })
        .onConflictDoUpdate({
          target: [
            mirrorSnapshots.pactId,
            mirrorSnapshots.userId,
            mirrorSnapshots.monthNumber,
          ],
          set: {
            checkpointType,
            storageKey: newKey,
            sha256: processed.sha256,
            isPublicShame: false,
            moderationStatus: "ok",
            updatedAt: now,
          },
        })
        .returning();

      if (monthNumber === 0) {
        await tx
          .update(pactMembers)
          .set({ day1MirrorUploaded: true })
          .where(eq(pactMembers.id, memberRows[0].id));
      }

      return { snapshot: upserted, previousStorageKey: oldKey };
    });

    if (previousStorageKey && previousStorageKey !== newKey) {
      await deleteStorageObject(previousStorageKey).catch(() => {});
    }

    return NextResponse.json(
      {
        ok: true,
        snapshot: {
          ...snapshot,
          mediaUrl: `/api/media/${snapshot.storageKey}`,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    if (savedStorageKey) {
      await deleteStorageObject(savedStorageKey).catch(() => {});
    }
    return handleRouteError(err);
  }
}
