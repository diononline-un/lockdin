import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { pactMembers, pacts, users } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { isHostedMode, isLimP2pEnabled } from "@/lib/config";
import {
  createCardSetupIntent,
  ensureStripeCustomer,
  verifySucceededCardSetupIntent,
} from "@/lib/payments/stripe";
import { handleRouteError, jsonError, parseJsonBody } from "@/app/api/_lib/http";

const confirmPaymentMethodSchema = z.object({
  setupIntentId: z.string().trim().min(4).max(160),
});

export async function POST(): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError("SELF_HOSTED_MODE", 403, "LIM billing is only available in hosted mode.");
    }
    if (!isLimP2pEnabled()) {
      return jsonError(
        "LIM_DISABLED",
        403,
        "Locked-In Mode (LIM) is disabled pending BaFin/ZAG clearance."
      );
    }

    const user = await requireSessionUser();
    const customer = await ensureStripeCustomer({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      existingCustomerId: user.stripeCustomerId,
    });

    if (customer.customerId !== user.stripeCustomerId) {
      await db
        .update(users)
        .set({ stripeCustomerId: customer.customerId, updatedAt: new Date() })
        .where(eq(users.id, user.id));
    }

    const intent = await createCardSetupIntent({
      customerId: customer.customerId,
      userId: user.id,
    });

    return NextResponse.json({
      ok: true,
      customerId: customer.customerId,
      setupIntentId: intent.setupIntentId,
      clientSecret: intent.clientSecret,
      mock: intent.mock,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    if (!isHostedMode()) {
      return jsonError("SELF_HOSTED_MODE", 403, "LIM billing is only available in hosted mode.");
    }
    if (!isLimP2pEnabled()) {
      return jsonError(
        "LIM_DISABLED",
        403,
        "Locked-In Mode (LIM) is disabled pending BaFin/ZAG clearance."
      );
    }

    const user = await requireSessionUser();
    const body = await parseJsonBody(request, confirmPaymentMethodSchema);
    if (!body.ok) return body.response;

    if (!user.stripeCustomerId) {
      return jsonError(
        "MISSING_STRIPE_CUSTOMER",
        400,
        "Create a card SetupIntent before confirming a payment method."
      );
    }

    // CRITICAL [RT-K04]: Never trust a client-supplied paymentMethodId; verify SetupIntent server-side.
    const verified = await verifySucceededCardSetupIntent({
      setupIntentId: body.data.setupIntentId,
      expectedCustomerId: user.stripeCustomerId,
      expectedUserId: user.id,
    });

    if (!verified.ok) {
      const codeUpper = verified.code.toUpperCase();
      const status =
        codeUpper.includes("MISMATCH") ||
        codeUpper.includes("FORBIDDEN") ||
        codeUpper.includes("OWNER")
          ? 403
          : 400;
      return jsonError(verified.code, status, verified.message);
    }

    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          stripeDefaultPaymentMethodId: verified.paymentMethodId,
          stripeCardFingerprint: verified.fingerprint,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));

      // Mark user's active/signed recruiting LIM pact memberships as payment-ready.
      const recruitingLimPacts = await tx
        .select({ memberId: pactMembers.id })
        .from(pactMembers)
        .innerJoin(pacts, eq(pactMembers.pactId, pacts.id))
        .where(
          and(
            eq(pactMembers.userId, user.id),
            ne(pactMembers.status, "withdrawn"),
            eq(pacts.stakeMode, "locked_in_mode"),
            eq(pacts.status, "recruiting")
          )
        );

      for (const row of recruitingLimPacts) {
        await tx
          .update(pactMembers)
          .set({ limPaymentReady: true })
          .where(eq(pactMembers.id, row.memberId));
      }
    });

    return NextResponse.json({
      ok: true,
      hasPaymentMethod: true,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
