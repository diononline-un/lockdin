import { NextResponse, type NextRequest } from "next/server";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SESSION_COOKIE_NAME = "lockdin_session";

function isExemptPath(pathname: string): boolean {
  if (pathname === "/api/health" || pathname === "/api/cron/run") {
    return true;
  }
  if (pathname === "/api/webhooks" || pathname.startsWith("/api/webhooks/")) {
    return true;
  }
  return false;
}

function getAllowedOrigins(request: NextRequest): Set<string> {
  const origins = new Set<string>([request.nextUrl.origin]);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL; request.nextUrl.origin remains active.
    }
  }
  return origins;
}

function parseOriginHeader(rawValue: string): string | null {
  try {
    const parsed = new URL(rawValue);
    if (parsed.origin === "null") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/")) {
    return NextResponse.next();
  }
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return NextResponse.next();
  }
  if (isExemptPath(pathname)) {
    return NextResponse.next();
  }

  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return NextResponse.json({ error: "CSRF_CROSS_SITE" }, { status: 403 });
  }

  const allowedOrigins = getAllowedOrigins(request);
  const originHeader = request.headers.get("origin");

  if (originHeader !== null) {
    const parsedOrigin = parseOriginHeader(originHeader);
    if (!parsedOrigin || !allowedOrigins.has(parsedOrigin)) {
      return NextResponse.json({ error: "CSRF_ORIGIN_MISMATCH" }, { status: 403 });
    }
    return NextResponse.next();
  }

  // Origin absent: if a session cookie is present, enforce strictly same-origin Sec-Fetch-Site or Referer.
  // Non-browser API clients without cookies remain allowed when Sec-Fetch-Site is not cross-site.
  if (request.cookies.has(SESSION_COOKIE_NAME)) {
    if (secFetchSite === "same-origin") {
      return NextResponse.next();
    }
    const refererHeader = request.headers.get("referer");
    if (refererHeader) {
      const refererOrigin = parseOriginHeader(refererHeader);
      if (refererOrigin && allowedOrigins.has(refererOrigin)) {
        return NextResponse.next();
      }
      return NextResponse.json({ error: "CSRF_ORIGIN_MISMATCH" }, { status: 403 });
    }
    return NextResponse.json({ error: "CSRF_ORIGIN_MISMATCH" }, { status: 403 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
