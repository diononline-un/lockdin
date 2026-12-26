import type { WorkoutCategory } from "../../db/schema";
import { getConfig } from "../config";
import type { NormalizedExternalWorkout } from "./hevy";

const STRAVA_AUTH_URL = "https://www.strava.com/oauth/authorize";
const STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token";
const STRAVA_API_BASE = "https://www.strava.com/api/v3";

export interface StravaTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athlete?: { id: number };
}

export interface StravaActivityRaw {
  id: number;
  name?: string;
  description?: string | null;
  type?: string;
  sport_type?: string;
  start_date: string;
  moving_time?: number;
  elapsed_time?: number;
  distance?: number;
  calories?: number;
}

export function buildStravaAuthUrl(params: { state: string; redirectUri: string }): string {
  const { strava } = getConfig();
  if (!strava.clientId) {
    throw new Error("STRAVA_CLIENT_ID is not configured.");
  }
  const url = new URL(STRAVA_AUTH_URL);
  url.searchParams.set("client_id", strava.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("approval_prompt", "auto");
  url.searchParams.set("scope", "read,activity:read_all");
  url.searchParams.set("state", params.state);
  return url.toString();
}

export async function exchangeStravaCode(code: string): Promise<StravaTokenResponse> {
  const { strava } = getConfig();
  if (!strava.clientId || !strava.clientSecret) {
    throw new Error("Strava OAuth credentials are not configured.");
  }
  const res = await fetch(STRAVA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: strava.clientId,
      client_secret: strava.clientSecret,
      code,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) {
    throw new Error(`Strava token exchange failed (${res.status}).`);
  }
  return (await res.json()) as StravaTokenResponse;
}

export async function refreshStravaToken(refreshToken: string): Promise<StravaTokenResponse> {
  const { strava } = getConfig();
  if (!strava.clientId || !strava.clientSecret) {
    throw new Error("Strava OAuth credentials are not configured.");
  }
  const res = await fetch(STRAVA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: strava.clientId,
      client_secret: strava.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    throw new Error(`Strava token refresh failed (${res.status}).`);
  }
  return (await res.json()) as StravaTokenResponse;
}

export async function fetchStravaActivity(
  accessToken: string,
  activityId: string | number
): Promise<StravaActivityRaw | null> {
  const res = await fetch(
    `${STRAVA_API_BASE}/activities/${encodeURIComponent(String(activityId))}`,
    {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Strava activity fetch error (${res.status}).`);
  }
  return (await res.json()) as StravaActivityRaw;
}

function mapStravaSportToCategory(sportRaw: string): WorkoutCategory {
  const s = sportRaw.toLowerCase();
  if (s.includes("weight") || s.includes("strength") || s.includes("crossfit")) return "gym";
  if (s.includes("pilates")) return "pilates";
  if (s.includes("yoga")) return "yoga";
  if (s.includes("hike") || s.includes("walk") || s.includes("trail")) return "hike";
  if (s.includes("climb") || s.includes("boulder")) return "climb";
  if (
    s.includes("tennis") ||
    s.includes("padel") ||
    s.includes("squash") ||
    s.includes("pickleball") ||
    s.includes("badminton")
  ) {
    return "racket";
  }
  if (s.includes("swim")) return "swim";
  if (s.includes("dance") || s.includes("box") || s.includes("soccer") || s.includes("football")) {
    return "dance";
  }
  if (s.includes("workout")) return "gym";
  return "cardio";
}

export function normalizeStravaActivity(raw: StravaActivityRaw): NormalizedExternalWorkout {
  const sport = raw.sport_type || raw.type || "Run";
  const seconds = raw.moving_time ?? raw.elapsed_time ?? 0;
  const durationMinutes = seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 30;
  const performedAt = new Date(raw.start_date);

  return {
    externalId: String(raw.id),
    title: raw.name?.trim() || `Strava ${sport}`,
    note: raw.description ?? null,
    performedAt: Number.isNaN(performedAt.getTime()) ? new Date() : performedAt,
    durationMinutes,
    categoryHint: mapStravaSportToCategory(sport),
    metricsJson: {
      durationMinutes,
      ...(typeof raw.distance === "number" ? { distanceMeters: Math.round(raw.distance) } : {}),
      ...(typeof raw.calories === "number" ? { calories: Math.round(raw.calories) } : {}),
      workoutType: sport,
      externalUrl: `https://www.strava.com/activities/${raw.id}`,
    },
  };
}
