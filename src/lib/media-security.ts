const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SAFE_KEY_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,254}$/;

export type DetectedImageFormat = "jpeg" | "png" | "webp" | "gif" | "heic" | "avif";

export function isValidUuid(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  return UUID_REGEX.test(value.trim());
}

/**
 * Validates an object storage key strictly against path traversal and control-character attacks ([M-01]).
 */
export function assertSafeStorageKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) {
    throw new Error("Storage key must not be empty.");
  }
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
    throw new Error("Invalid storage key path.");
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes("%2e") || lower.includes("%2f") || lower.includes("%5c")) {
    throw new Error("Encoded traversal characters are forbidden in storage keys.");
  }
  if (!SAFE_KEY_REGEX.test(trimmed)) {
    throw new Error("Storage key contains disallowed characters.");
  }
  const segments = trimmed.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error("Storage key contains invalid path segments.");
  }
  return trimmed;
}

/**
 * Hardened security headers for private uploaded media responses ([M-01], [H-04]).
 */
export function getHardenedMediaHeaders(
  contentType: string,
  contentLength?: number
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, no-store, max-age=0",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Disposition": "inline",
  };
  if (typeof contentLength === "number" && Number.isFinite(contentLength) && contentLength >= 0) {
    headers["Content-Length"] = String(Math.trunc(contentLength));
  }
  return headers;
}

/**
 * Validates binary magic bytes to reject disguised SVG/HTML/script payloads before Sharp decoding.
 */
export function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  // GIF: GIF87a or GIF89a
  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
    return "gif";
  }

  // ISO BMFF (HEIC/AVIF): bytes 4..8 == "ftyp"
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii").toLowerCase();
    if (brand === "avif" || brand === "avis") return "avif";
    if (
      brand === "heic" ||
      brand === "heix" ||
      brand === "hevc" ||
      brand === "hevx" ||
      brand === "mif1" ||
      brand === "msf1"
    ) {
      return "heic";
    }
  }

  return null;
}
