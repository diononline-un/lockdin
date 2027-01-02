import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { getEncryptionKey } from "./config";

const BCRYPT_COST = 12;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function deriveAes256Key(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(secret: string, input: string | Buffer): string {
  return crypto.createHmac("sha256", secret).update(input).digest("hex");
}

/**
 * Constant-time string comparison safe against unequal lengths.
 * Both inputs are SHA-256 hashed to fixed 32-byte digests prior to `timingSafeEqual`
 * so neither mismatched lengths throw nor length differences leak via early return.
 */
export function timingSafeCompare(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

function generateCodeFromAlphabet(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function generateInviteCode(length = 8): string {
  return generateCodeFromAlphabet(length);
}

export function generateReferralCode(length = 8): string {
  return generateCodeFromAlphabet(length);
}

export function generateNumericOtp(digits = 6): string {
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) {
    throw new Error("OTP digit count must be an integer between 4 and 10.");
  }
  const upperBound = 10 ** digits;
  return crypto.randomInt(0, upperBound).toString().padStart(digits, "0");
}

/**
 * Encrypts sensitive secrets (e.g. OAuth/API credentials) using AES-256-GCM.
 * Key is derived via SHA-256 of ENCRYPTION_KEY. Format: `<iv>.<authTag>.<ciphertext>` (base64url).
 */
export function encryptSecret(plaintext: string, secretKey = getEncryptionKey()): string {
  const key = deriveAes256Key(secretKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string, secretKey = getEncryptionKey()): string {
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format.");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid encrypted secret envelope parameters.");
  }
  const key = deriveAes256Key(secretKey);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Normalizes an email address for anti-self-referral deduplication:
 * - trims and lowercases
 * - strips `+alias` suffix on the local part
 * - strips dots and maps `googlemail.com` -> `gmail.com` for Gmail domains
 */
export function normalizeEmailForDedup(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex <= 0) return trimmed;

  let local = trimmed.slice(0, atIndex);
  let domain = trimmed.slice(atIndex + 1);

  const plusIndex = local.indexOf("+");
  if (plusIndex !== -1) {
    local = local.slice(0, plusIndex);
  }

  if (domain === "googlemail.com") {
    domain = "gmail.com";
  }
  if (domain === "gmail.com") {
    local = local.replaceAll(".", "");
  }

  return `${local}@${domain}`;
}
