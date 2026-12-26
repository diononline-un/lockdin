import { NextResponse } from "next/server";
import { runCronTick, verifyCronAuthorization } from "@/lib/cron-runner";
import { handleRouteError, jsonError } from "../../_lib/http";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!verifyCronAuthorization(request)) {
      return jsonError("UNAUTHORIZED", 401, "Invalid or missing cron bearer token.");
    }

    const summary = await runCronTick(new Date());
    return NextResponse.json(summary);
  } catch (err) {
    return handleRouteError(err);
  }
}
