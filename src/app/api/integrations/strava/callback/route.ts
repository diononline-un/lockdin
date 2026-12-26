import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { encryptSecret, timingSafeCompare } from "@/lib/crypto";
import { exchangeStravaCode } from "@/lib/integrations/strava";
import {
  getSafeAppBaseUrl,
  handleRouteError,
  jsonError,
  STRAVA_STATE_COOKIE_NAME,
} from "../../../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const url = new URL(request.url);
    const code = url.searchParams.get("code")?.trim();
    const state = url.searchParams.get("state")?.trim();
    const errorParam = url.searchParams.get("error")?.trim();

    if (errorParam) {
      const baseUrl = getSafeAppBaseUrl(request);
      const res = NextResponse.redirect(`${baseUrl}/settings?strava=cancelled`);
      res.cookies.delete(STRAVA_STATE_COOKIE_NAME);
      return res;
    }

    const cookieStore = await cookies();
    const storedState = cookieStore.get(STRAVA_STATE_COOKIE_NAME)?.value ?? "";

    if (!code || !state || !storedState || !timingSafeCompare(state, storedState)) {
      return jsonError("INVALID_OAUTH_STATE", 400, "Invalid or expired Strava OAuth state.");
    }

    const tokenRes = await exchangeStravaCode(code);
    const encryptedCredentials = encryptSecret(
      JSON.stringify({
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token,
        expiresAt: tokenRes.expires_at,
      })
    );

    const athleteId = tokenRes.athlete?.id != null ? String(tokenRes.athlete.id) : null;
    const now = new Date();

    await db
      .insert(integrations)
      .values({
        userId: user.id,
        provider: "strava",
        encryptedCredentials,
        externalAthleteId: athleteId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [integrations.userId, integrations.provider],
        set: {
          encryptedCredentials,
          externalAthleteId: athleteId,
          updatedAt: now,
        },
      });

    const baseUrl = getSafeAppBaseUrl(request);
    const response = NextResponse.redirect(`${baseUrl}/settings?strava=connected`);
    response.cookies.set(STRAVA_STATE_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 0,
      expires: new Date(0),
      path: "/",
    });
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
