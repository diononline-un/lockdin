import { NextResponse } from "next/server";
import { destroyCurrentSession } from "@/lib/auth";
import { handleRouteError } from "../../_lib/http";

export async function POST(): Promise<NextResponse> {
  try {
    await destroyCurrentSession();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
