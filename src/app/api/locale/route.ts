import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { handleRouteError, parseJsonBody, setLocaleCookie } from "../_lib/http";

const localeSchema = z.object({
  locale: z.enum(["en", "de"]),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await parseJsonBody(request, localeSchema);
    if (!body.ok) return body.response;

    const user = await getSessionUser();
    if (user) {
      await db
        .update(users)
        .set({ locale: body.data.locale, updatedAt: new Date() })
        .where(eq(users.id, user.id));
    }

    const response = NextResponse.json({ ok: true, locale: body.data.locale });
    setLocaleCookie(response, body.data.locale);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
