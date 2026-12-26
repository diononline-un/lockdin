import { promises as fs } from "node:fs";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import { getConfig } from "../config";
import { sha256Hex } from "../crypto";
import { assertSafeStorageKey, detectImageFormat, isValidUuid } from "../media-security";

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

export interface ProcessedImage {
  buffer: Buffer;
  mimeType: "image/webp";
  extension: "webp";
  sha256: string;
  width: number;
  height: number;
}

let cachedS3Client: S3Client | null = null;
let cachedS3Signature = "";

function getS3Client(): { client: S3Client; bucket: string } {
  const { s3 } = getConfig();
  if (!s3.bucket || !s3.accessKeyId || !s3.secretAccessKey) {
    throw new Error("S3 storage configuration is incomplete.");
  }
  const signature = `${s3.endpoint ?? ""}|${s3.region}|${s3.bucket}|${s3.accessKeyId}`;
  if (!cachedS3Client || cachedS3Signature !== signature) {
    cachedS3Client = new S3Client({
      region: s3.region,
      endpoint: s3.endpoint ?? undefined,
      forcePathStyle: Boolean(s3.endpoint),
      credentials: {
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
      },
    });
    cachedS3Signature = signature;
  }
  return { client: cachedS3Client, bucket: s3.bucket };
}

function resolveLocalPath(key: string): string {
  const safeKey = assertSafeStorageKey(key);
  const baseDir = path.resolve(getConfig().storageLocalDir);
  const publicDir = path.resolve(process.cwd(), "public");
  if (baseDir === publicDir || baseDir.startsWith(`${publicDir}${path.sep}`)) {
    throw new Error("STORAGE_LOCAL_DIR must be stored outside the public/ directory.");
  }
  const resolved = path.resolve(baseDir, safeKey);
  if (!resolved.startsWith(`${baseDir}${path.sep}`)) {
    throw new Error("Resolved storage path escapes STORAGE_LOCAL_DIR.");
  }
  return resolved;
}

/**
 * Validates image magic bytes, enforces decompression-bomb pixel ceiling, auto-rotates,
 * resizes to max 1600px, encodes as WebP, and strips ALL EXIF/IPTC/XMP/GPS metadata ([M-01], [H-04]).
 */
export async function processAndStripImage(
  input: Buffer,
  maxDimensionPx = 1600
): Promise<ProcessedImage> {
  if (input.length === 0 || input.length > MAX_UPLOAD_BYTES) {
    throw new Error("Image file size must be between 1 byte and 12 MB.");
  }

  const format = detectImageFormat(input);
  if (!format) {
    throw new Error("Unsupported or unsafe image format.");
  }

  const safeMax = Math.max(256, Math.min(2048, Math.trunc(maxDimensionPx)));

  // Calling Sharp WITHOUT `.withMetadata()` strips EXIF, GPS, IPTC, and XMP metadata.
  const { data, info } = await sharp(input, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "error",
  })
    .rotate()
    .resize({
      width: safeMax,
      height: safeMax,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    mimeType: "image/webp",
    extension: "webp",
    sha256: sha256Hex(data),
    width: info.width,
    height: info.height,
  };
}

export async function saveStorageObject(
  key: string,
  data: Buffer,
  contentType: string
): Promise<string> {
  const safeKey = assertSafeStorageKey(key);
  const cfg = getConfig();

  if (cfg.storageDriver === "s3") {
    const { client, bucket } = getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: safeKey,
        Body: data,
        ContentType: contentType,
        CacheControl: "private, no-store",
      })
    );
    return safeKey;
  }

  const targetPath = resolveLocalPath(safeKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, data, { mode: 0o600 });
  return safeKey;
}

export async function readStorageObject(key: string): Promise<Buffer | null> {
  const safeKey = assertSafeStorageKey(key);
  const cfg = getConfig();

  if (cfg.storageDriver === "s3") {
    try {
      const { client, bucket } = getS3Client();
      const response = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: safeKey })
      );
      if (!response.Body) return null;
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NoSuchKey" || name === "NotFound") return null;
      throw err;
    }
  }

  const targetPath = resolveLocalPath(safeKey);
  try {
    return await fs.readFile(targetPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export async function deleteStorageObject(key: string): Promise<void> {
  const safeKey = assertSafeStorageKey(key);
  const cfg = getConfig();

  if (cfg.storageDriver === "s3") {
    const { client, bucket } = getS3Client();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: safeKey }));
    return;
  }

  const targetPath = resolveLocalPath(safeKey);
  try {
    await fs.unlink(targetPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
}

export function buildWorkoutPhotoKey(
  pactId: string,
  userId: string,
  fileId: string,
  extension = "webp"
): string {
  if (!isValidUuid(pactId) || !isValidUuid(userId) || !isValidUuid(fileId)) {
    throw new Error("Invalid UUID supplied for workout photo storage key.");
  }
  return assertSafeStorageKey(`workouts/${pactId}/${userId}/${fileId}.${extension}`);
}

export function buildMirrorPhotoKey(
  pactId: string,
  userId: string,
  monthNumber: number,
  fileId: string,
  extension = "webp"
): string {
  if (!isValidUuid(pactId) || !isValidUuid(userId) || !isValidUuid(fileId)) {
    throw new Error("Invalid UUID supplied for mirror photo storage key.");
  }
  const safeMonth = Math.max(0, Math.min(99, Math.trunc(monthNumber)));
  return assertSafeStorageKey(
    `mirrors/${pactId}/${userId}/m${safeMonth}_${fileId}.${extension}`
  );
}
