import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { validatePushEndpoint } from "@/lib/push";
import { handleRouteError, jsonError, parseJsonBody } from "../../_lib/http";

const subscribeSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
  keys: z
    .object({
      p256dh: z.string().trim().min(10).max(512),
      auth: z.string().trim().min(6).max(256),
    })
    .optional(),
  p256dh: z.string().trim().min(10).max(512).optional(),
  auth: z.string().trim().min(6).max(256).optional(),
});

const deleteSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, subscribeSchema);
    if (!body.ok) return body.response;

    // CRITICAL [M-01]: Strictly validate push endpoint against SSRF allowlist.
    const ssrfCheck = validatePushEndpoint(body.data.endpoint);
    if (!ssrfCheck.ok) {
      return jsonError(
        "INVALID_PUSH_ENDPOINT",
        400,
        ssrfCheck.error ?? "Push endpoint is not allowed."
      );
    }

    const p256dh = body.data.keys?.p256dh ?? body.data.p256dh;
    const auth = body.data.keys?.auth ?? body.data.auth;
    if (!p256dh || !auth) {
      return jsonError("MISSING_PUSH_KEYS", 400, "Both p256dh and auth keys are required.");
    }

    await db
      .insert(pushSubscriptions)
      .values({
        userId: user.id,
        endpoint: body.data.endpoint,
        p256dh,
        auth,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId: user.id,
          p256dh,
          auth,
        },
      });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, deleteSchema);
    if (!body.ok) return body.response;

    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, user.id),
          eq(pushSubscriptions.endpoint, body.data.endpoint)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
