/**
 * Defends against open redirects on `?next=` parameters across auth flows.
 * Rejects protocol-relative URLs (`//evil.com`), backslashes (`/\evil.com`),
 * external schemes (`https://`, `javascript:`), and control characters.
 */
export function getSafeNextPath(
  raw: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return fallback;

  try {
    const parsed = new URL(trimmed, "https://lockdin.local");
    if (parsed.origin !== "https://lockdin.local") return fallback;
    if (parsed.pathname.startsWith("//")) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
