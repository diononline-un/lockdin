import { NextResponse } from "next/server";
import { loadSoloLeaderboard, loadTeamLeaderboard } from "@/lib/public-rankings";
import { handleRouteError } from "../../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const [solo, teams] = await Promise.all([
      loadSoloLeaderboard(),
      loadTeamLeaderboard(),
    ]);

    return NextResponse.json(
      { solo, teams },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
