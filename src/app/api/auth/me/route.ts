import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  requireSessionUser,
  sanitizeUserForClient,
  validateTimezoneChange,
} from "@/lib/auth";
import { isPublicShamePhotosEnabled } from "@/lib/config";
import {
  computeAvatarInitials,
  handleRouteError,
  hasUserActivePact,
  jsonError,
  parseJsonBody,
  setLocaleCookie,
} from "../../_lib/http";

export const dynamic = "force-dynamic";

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  paypalMeHandle: z
    .union([
      z.string().trim().regex(/^[a-zA-Z0-9._-]{1,60}$/, "Invalid PayPal.Me handle format."),
      z.literal(""),
      z.null(),
    ])
    .optional(),
  locale: z.enum(["en", "de"]).optional(),
  cycleRecoveryOptIn: z.boolean().optional(),
  publicLeaderboardOptIn: z.boolean().optional(),
  publicShameOptIn: z.boolean().optional(),
  publicShamePhotosOptIn: z.boolean().optional(),
  smsAlertsEnabled: z.boolean().optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const hasActivePact = await hasUserActivePact(user.id);
    return NextResponse.json({
      user: sanitizeUserForClient(user),
      hasActivePact,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const body = await parseJsonBody(request, updateProfileSchema);
    if (!body.ok) return body.response;

    const data = body.data;
    const hasActivePact = await hasUserActivePact(user.id);
    const now = new Date();
    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: now,
    };

    if (data.displayName !== undefined) {
      updates.displayName = data.displayName;
      updates.avatarInitials = computeAvatarInitials(data.displayName);
    }

    if (data.paypalMeHandle !== undefined) {
      updates.paypalMeHandle = data.paypalMeHandle ? data.paypalMeHandle : null;
    }

    if (data.locale !== undefined) {
      updates.locale = data.locale;
    }

    if (data.cycleRecoveryOptIn !== undefined) {
      if (
        data.cycleRecoveryOptIn &&
        (!user.art9ConsentAt || user.art9ConsentRevokedAt !== null)
      ) {
        return jsonError(
          "ART9_CONSENT_REQUIRED",
          400,
          "Explicit GDPR Art. 9 consent is required to enable cycle recovery flex."
        );
      }
      updates.cycleRecoveryOptIn = data.cycleRecoveryOptIn;
    }

    if (data.publicLeaderboardOptIn !== undefined) {
      updates.publicLeaderboardOptIn = data.publicLeaderboardOptIn;
    }

    if (data.publicShameOptIn !== undefined) {
      if (data.publicShameOptIn && !user.age18ConfirmedAt) {
        return jsonError(
          "AGE_18_REQUIRED",
          400,
          "Age 18+ confirmation is required to opt into the public Wall of Shame."
        );
      }
      updates.publicShameOptIn = data.publicShameOptIn;
      if (!data.publicShameOptIn) {
        updates.publicShamePhotosOptIn = false;
      }
    }

    if (data.publicShamePhotosOptIn !== undefined) {
      if (data.publicShamePhotosOptIn) {
        if (!isPublicShamePhotosEnabled()) {
          return jsonError(
            "SHAME_PHOTOS_DISABLED",
            403,
            "Public Wall of Shame photos are disabled on this deployment."
          );
        }
        const effectivePublicShameOptIn =
          data.publicShameOptIn !== undefined ? data.publicShameOptIn : user.publicShameOptIn;
        if (!effectivePublicShameOptIn) {
          return jsonError(
            "SHAME_OPT_IN_REQUIRED",
            400,
            "Enable public Wall of Shame opt-in before enabling public shame photos."
          );
        }
        if (!user.age18ConfirmedAt) {
          return jsonError(
            "AGE_18_REQUIRED",
            400,
            "Age 18+ confirmation is required to enable public shame photos."
          );
        }
        if (!user.art9ConsentAt || user.art9ConsentRevokedAt !== null) {
          return jsonError(
            "ART9_CONSENT_REQUIRED",
            400,
            "Active GDPR Art. 9 consent is required to enable public shame photos."
          );
        }
      }
      updates.publicShamePhotosOptIn = data.publicShamePhotosOptIn;
    }

    if (data.smsAlertsEnabled !== undefined) {
      if (data.smsAlertsEnabled && !user.phoneVerifiedAt) {
        return jsonError(
          "PHONE_NOT_VERIFIED",
          400,
          "Verify your phone number before enabling SMS alerts."
        );
      }
      updates.smsAlertsEnabled = data.smsAlertsEnabled;
    }

    if (data.timezone !== undefined) {
      const tzCheck = validateTimezoneChange(user, data.timezone, hasActivePact, now);
      if (!tzCheck.ok) {
        const status =
          tzCheck.code === "TIMEZONE_LOCKED_ACTIVE_PACT"
            ? 409
            : tzCheck.code === "TIMEZONE_COOLDOWN_30D"
              ? 429
              : 400;
        return jsonError(tzCheck.code, status, tzCheck.error, {
          ...(tzCheck.availableAt ? { availableAt: tzCheck.availableAt } : {}),
        });
      }
      if (!tzCheck.unchanged) {
        updates.timezone = data.timezone;
        updates.timezoneChangedAt = now;
      }
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, user.id))
      .returning();

    const response = NextResponse.json({
      user: sanitizeUserForClient(updated),
      hasActivePact,
    });
    if (data.locale !== undefined) {
      setLocaleCookie(response, data.locale);
    }
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
