import { NextResponse } from "next/server";
import { isPublicShamePhotosEnabled } from "@/lib/config";
import { loadWallOfShame } from "@/lib/public-rankings";
import { handleRouteError } from "../../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const entries = await loadWallOfShame();
    return NextResponse.json(
      {
        entries,
        publicPhotosEnabled: isPublicShamePhotosEnabled(),
      },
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
