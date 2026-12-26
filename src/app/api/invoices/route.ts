import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoices } from "@/db/schema";
import { requireSessionUser } from "@/lib/auth";
import { handleRouteError } from "../_lib/http";

export const dynamic = "force-dynamic";

/**
 * Lists user invoices with MoR `hostedReceiptUrl` (sole invoice compliance per § 14c UStG [H-05]).
 */
export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireSessionUser();
    const rows = await db
      .select({
        id: invoices.id,
        provider: invoices.provider,
        externalId: invoices.externalId,
        kind: invoices.kind,
        grossAmountCents: invoices.grossAmountCents,
        vatAmountCents: invoices.vatAmountCents,
        morFeeCents: invoices.morFeeCents,
        netAmountCents: invoices.netAmountCents,
        currency: invoices.currency,
        status: invoices.status,
        hostedReceiptUrl: invoices.hostedReceiptUrl,
        createdAt: invoices.createdAt,
      })
      .from(invoices)
      .where(eq(invoices.userId, user.id))
      .orderBy(desc(invoices.createdAt));

    return NextResponse.json({
      invoices: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
