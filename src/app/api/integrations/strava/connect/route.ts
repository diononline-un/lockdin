import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { randomToken } from "@/lib/crypto";
import { buildStravaAuthUrl } from "@/lib/integrations/strava";
import {
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  STRAVA_STATE_COOKIE_NAME,
} from "../../../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    await requireSessionUser();
    const state = randomToken(24);
    const baseUrl = getSafeAppBaseUrl(request);
    const redirectUri = `${baseUrl}/api/integrations/strava/callback`;

    let authUrl: string;
    try {
      authUrl = buildStravaAuthUrl({ state, redirectUri });
    } catch (err) {
      return jsonError(
        "STRAVA_NOT_CONFIGURED",
        503,
        err instanceof Error ? err.message : "Strava OAuth is not configured."
      );
    }

    const response = NextResponse.redirect(authUrl);
    // CRITICAL [M-01]: Set httpOnly, SameSite=Lax, and Secure (in prod) OAuth state cookie.
    response.cookies.set(STRAVA_STATE_COOKIE_NAME, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 600,
      path: "/",
    });
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
