import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getSessionContext, revokeOtherSessions } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  parseJsonBody,
  rateLimitResponse,
} from "../../_lib/http";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8, "New password must be at least 8 characters.").max(200),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await getSessionContext();
    if (!ctx) {
      return jsonError("UNAUTHORIZED", 401, "Authentication required.");
    }

    const meta = getRequestMeta(request);
    const rl = await checkRateLimit(`change-password:${ctx.user.id}:${meta.ip}`, 10, 900);
    if (!rl.allowed) {
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await parseJsonBody(request, changePasswordSchema);
    if (!body.ok) return body.response;

    const valid = await verifyPassword(body.data.currentPassword, ctx.user.passwordHash);
    if (!valid) {
      return jsonError("INVALID_CURRENT_PASSWORD", 400, "Current password is incorrect.");
    }

    const newHash = await hashPassword(body.data.newPassword);
    await db
      .update(users)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(eq(users.id, ctx.user.id));

    // CRITICAL [M-01]: Revoke all other sessions on password change.
    await revokeOtherSessions(ctx.user.id, ctx.session.tokenHash);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
