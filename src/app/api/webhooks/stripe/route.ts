import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { db } from "@/db";
import {
  commitmentCashbackEvents,
  commitmentPasses,
  invoices,
  ledgerEntries,
  users,
  type InvoiceKind,
  type InvoiceProvider,
  type LedgerMetadata,
} from "@/db/schema";
import {
  sendCommitmentPassConfirmationEmail,
  sendSeasonPassConfirmationEmail,
} from "@/lib/email";
import {
  COMMITMENT_PASS_TIERS,
  getInvoiceKindForCommitmentTier,
  isCommitmentPassInvoiceKind,
} from "@/lib/engine/commitment-pass";
import { isValidUuid } from "@/lib/media-security";
import { computeTrueMorAmounts } from "@/lib/payments/mor";
import { getStripeClient, shouldUseMockStripe, verifyStripeWebhookEvent } from "@/lib/payments/stripe";
import {
  clawbackReferralCommissionForInvoice,
  recordReferralCommissionForInvoice,
} from "@/lib/referrals";
import {
  activateCommitmentPassTx,
  isCommitmentTier,
  refundCommitmentPassByInvoiceTx,
} from "@/app/api/_lib/commitment-pass";
import { handleRouteError, jsonError } from "@/app/api/_lib/http";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Stripe webhook handler ([K-01], [K-08], [M-01]):
 * - Verifies Stripe signature over raw request body.
 * - `checkout.session.completed`: enforces `payment_status === "paid"`, idempotent invoice insert.
 * - `charge.refunded` / `charge.dispute.created`: marks invoice refunded/disputed, claws back
 *   even `"payable"` referral commissions, and inserts ledger refund/dispute_clawback rows.
 * - `account.updated`: syncs `stripeConnectPayoutsEnabled`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody = await request.text();
    const sigHeader = request.headers.get("stripe-signature");

    let event: Stripe.Event;
    try {
      event = verifyStripeWebhookEvent(rawBody, sigHeader);
    } catch (err) {
      return jsonError(
        "INVALID_SIGNATURE",
        400,
        err instanceof Error ? err.message : "Invalid Stripe signature."
      );
    }

    const now = new Date();

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;

      // CRITICAL [K-08]: Only fulfill strictly paid checkout sessions.
      if (session.payment_status !== "paid") {
        return NextResponse.json({ ok: true, ignored: true, reason: "NOT_PAID" });
      }

      const userId = session.metadata?.lockdinUserId;
      const tier = session.metadata?.tier === "group" ? "group" : "solo";
      if (!userId) {
        return NextResponse.json({ ok: true, ignored: true, reason: "NO_USER_METADATA" });
      }

      const rawCommitmentPassId = session.metadata?.commitmentPassId?.trim();
      const rawCommitmentTier = session.metadata?.commitmentTier?.trim().toLowerCase();
      const grossAmountCents = Math.max(0, session.amount_total ?? 0);
      const currency = (session.currency ?? "eur").toUpperCase();
      const amounts = computeTrueMorAmounts({
        grossAmountCents,
        subtotalCents: session.amount_subtotal ?? null,
        vatAmountCents: session.total_details?.amount_tax ?? null,
      });

      const sessionPaymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id ?? null;
      const invoiceExternalId = sessionPaymentIntentId ?? session.id;

      // Retrieve card fingerprint outside DB transactions for anti-self-referral checks (MITTEL-07).
      let cardFingerprint: string | null = null;
      if (
        session.payment_intent &&
        typeof session.payment_intent === "object" &&
        session.payment_intent.latest_charge &&
        typeof session.payment_intent.latest_charge === "object"
      ) {
        cardFingerprint =
          session.payment_intent.latest_charge.payment_method_details?.card?.fingerprint ??
          null;
      }
      if (
        !cardFingerprint &&
        !shouldUseMockStripe() &&
        sessionPaymentIntentId?.startsWith("pi_")
      ) {
        try {
          const paymentIntent = await getStripeClient().paymentIntents.retrieve(
            sessionPaymentIntentId,
            { expand: ["latest_charge"] }
          );
          const latestCharge =
            paymentIntent.latest_charge && typeof paymentIntent.latest_charge === "object"
              ? paymentIntent.latest_charge
              : null;
          cardFingerprint = latestCharge?.payment_method_details?.card?.fingerprint ?? null;
        } catch (err) {
          console.warn(
            `[LOCKDIN][STRIPE] Could not fetch card fingerprint for ${sessionPaymentIntentId}:`,
            err instanceof Error ? err.message : err
          );
        }
      }

      if (rawCommitmentPassId || rawCommitmentTier) {
        if (
          !rawCommitmentPassId ||
          !isValidUuid(rawCommitmentPassId) ||
          !isCommitmentTier(rawCommitmentTier)
        ) {
          return jsonError(
            "INVALID_COMMITMENT_METADATA",
            400,
            "Invalid commitmentPassId or commitmentTier metadata."
          );
        }

        if (currency !== "EUR") {
          return jsonError("INVALID_CURRENCY", 400, "Commitment Pass transactions must be in EUR.");
        }

        const expectedGrossCents = COMMITMENT_PASS_TIERS[rawCommitmentTier].grossAmountCents;
        if (grossAmountCents < expectedGrossCents) {
          return jsonError(
            "UNDERPAID_TRANSACTION",
            400,
            `Transaction gross amount (${grossAmountCents}) is below the required price (${expectedGrossCents}) for the ${rawCommitmentTier} Commitment Pass.`
          );
        }

        const commitmentKind = getInvoiceKindForCommitmentTier(rawCommitmentTier);

        const fulfilledCommitment = await db.transaction(async (tx) => {
          const userRows = await tx
            .select()
            .from(users)
            .where(eq(users.id, userId))
            .limit(1);
          if (userRows.length === 0 || userRows[0].deletedAt) {
            return { kind: "ignored" as const };
          }
          const user = userRows[0];

          const [pass] = await tx
            .select()
            .from(commitmentPasses)
            .where(
              and(
                eq(commitmentPasses.id, rawCommitmentPassId),
                eq(commitmentPasses.userId, user.id)
              )
            )
            .for("update")
            .limit(1);

          if (!pass || pass.tier !== rawCommitmentTier) {
            return { kind: "mismatch" as const };
          }
          if (grossAmountCents < pass.grossAmountCents) {
            return { kind: "underpaid" as const };
          }
          if (pass.status !== "pending_payment") {
            if (pass.status === "cancelled") {
              const insertedCancelled = await tx
                .insert(invoices)
                .values({
                  userId: user.id,
                  provider: "stripe_managed",
                  externalId: invoiceExternalId,
                  kind: commitmentKind,
                  grossAmountCents: amounts.grossAmountCents,
                  vatAmountCents: amounts.vatAmountCents,
                  morFeeCents: amounts.morFeeCents,
                  netAmountCents: amounts.netAmountCents,
                  currency,
                  status: "paid",
                  hostedReceiptUrl: null,
                })
                .onConflictDoNothing()
                .returning();

              if (insertedCancelled.length > 0) {
                console.error(
                  `[LOCKDIN][STRIPE][ALERT] CANCELLED_PASS_PAID_MANUAL_REFUND_REQUIRED passId=${pass.id} invoiceId=${insertedCancelled[0].id} externalId=${invoiceExternalId} userId=${user.id} grossAmountCents=${amounts.grossAmountCents} currency=${currency}`
                );
                return {
                  kind: "cancelled_paid_alert" as const,
                  passId: pass.id,
                  invoiceId: insertedCancelled[0].id,
                };
              }
            }
            return { kind: "ignored" as const };
          }

          const insertedInvoices = await tx
            .insert(invoices)
            .values({
              userId: user.id,
              provider: "stripe_managed",
              externalId: invoiceExternalId,
              kind: commitmentKind,
              grossAmountCents: amounts.grossAmountCents,
              vatAmountCents: amounts.vatAmountCents,
              morFeeCents: amounts.morFeeCents,
              netAmountCents: amounts.netAmountCents,
              currency,
              status: "paid",
              hostedReceiptUrl: null,
            })
            .onConflictDoNothing()
            .returning();

          if (insertedInvoices.length === 0) {
            return { kind: "ignored" as const };
          }
          const invoice = insertedInvoices[0];

          const activated = await activateCommitmentPassTx(tx, {
            pass,
            user,
            provider: "stripe_managed",
            externalPaymentId: invoiceExternalId,
            now,
          });

          await recordReferralCommissionForInvoice(tx, invoice, user, {
            serviceFeeCents: pass.serviceFeeCents,
            cardFingerprint,
          });

          return { kind: "fulfilled" as const, user, invoice, pass: activated.pass };
        });

        if (fulfilledCommitment.kind === "mismatch") {
          return jsonError(
            "COMMITMENT_PASS_MISMATCH",
            400,
            "Commitment pass record does not match webhook metadata."
          );
        }
        if (fulfilledCommitment.kind === "underpaid") {
          return jsonError(
            "UNDERPAID_TRANSACTION",
            400,
            "Transaction gross amount is below the Commitment Pass gross price."
          );
        }
        if (fulfilledCommitment.kind === "cancelled_paid_alert") {
          return NextResponse.json({
            ok: true,
            alert: "CANCELLED_PASS_PAID_MANUAL_REFUND_REQUIRED",
            passId: fulfilledCommitment.passId,
            invoiceId: fulfilledCommitment.invoiceId,
          });
        }
        if (fulfilledCommitment.kind === "fulfilled") {
          await sendCommitmentPassConfirmationEmail({
            userId: fulfilledCommitment.user.id,
            toEmail: fulfilledCommitment.user.email,
            locale: fulfilledCommitment.user.locale,
            tier: fulfilledCommitment.pass.tier,
            grossAmountCents: fulfilledCommitment.invoice.grossAmountCents,
            serviceFeeCents: fulfilledCommitment.pass.serviceFeeCents,
            maxCashbackCents: fulfilledCommitment.pass.maxCashbackCents,
            currency: fulfilledCommitment.invoice.currency,
            rulesHash: fulfilledCommitment.pass.rulesHash,
            startsAt: fulfilledCommitment.pass.startsAt,
            endsAt: fulfilledCommitment.pass.endsAt,
            minWorkoutsPerWeek: fulfilledCommitment.pass.minWorkoutsPerWeek,
            blocksTotal: fulfilledCommitment.pass.blocksTotal,
            payoutCadence: fulfilledCommitment.pass.payoutCadence,
            morProvider: "stripe_managed",
          });
        }

        return NextResponse.json({ ok: true });
      }

      const kind = tier === "group" ? "season_pass_group" : "season_pass_solo";
      const expiresAt = new Date(now.getTime() + ONE_YEAR_MS);
      const fulfilled = await db.transaction(async (tx) => {
        const userRows = await tx
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (userRows.length === 0 || userRows[0].deletedAt) return null;
        const user = userRows[0];

        const sessionPaymentIntentId =
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id ?? null;
        const invoiceExternalId = sessionPaymentIntentId ?? session.id;

        const insertedInvoices = await tx
          .insert(invoices)
          .values({
            userId: user.id,
            provider: "stripe_managed",
            externalId: invoiceExternalId,
            kind,
            grossAmountCents: amounts.grossAmountCents,
            vatAmountCents: amounts.vatAmountCents,
            morFeeCents: amounts.morFeeCents,
            netAmountCents: amounts.netAmountCents,
            currency: (session.currency ?? "eur").toUpperCase(),
            status: "paid",
            hostedReceiptUrl: null,
          })
          .onConflictDoNothing()
          .returning();

        if (insertedInvoices.length === 0) {
          return null; // Already processed idempotently.
        }
        const invoice = insertedInvoices[0];

        await tx
          .update(users)
          .set({
            seasonPassTier: tier,
            seasonPassExpiresAt: expiresAt,
            seasonPassProvider: "stripe_managed",
            seasonPassExternalId: invoiceExternalId,
            updatedAt: now,
          })
          .where(eq(users.id, user.id));

        await recordReferralCommissionForInvoice(tx, invoice, user, {
          cardFingerprint,
        });

        return { user, invoice };
      });

      if (fulfilled) {
        await sendSeasonPassConfirmationEmail({
          userId: fulfilled.user.id,
          toEmail: fulfilled.user.email,
          locale: fulfilled.user.locale,
          tier,
          grossAmountCents: fulfilled.invoice.grossAmountCents,
          currency: fulfilled.invoice.currency,
          morProvider: "stripe_managed",
          expiresAt,
        });
      }

      return NextResponse.json({ ok: true });
    }

    if (event.type === "charge.refunded" || event.type === "charge.dispute.created") {
      const isDispute = event.type === "charge.dispute.created";
      const obj = event.data.object as Stripe.Charge | Stripe.Dispute;

      const paymentIntentId =
        typeof obj.payment_intent === "string"
          ? obj.payment_intent
          : obj.payment_intent?.id ?? null;

      const refundAmountCents = isDispute
        ? Math.max(0, Math.trunc((obj as Stripe.Dispute).amount ?? 0))
        : typeof (obj as Stripe.Charge).amount_refunded === "number"
          ? Math.max(0, Math.trunc((obj as Stripe.Charge).amount_refunded))
          : Math.max(0, Math.trunc((obj as Stripe.Charge).amount ?? 0));

      const chargeRefundsList = !isDispute ? (obj as Stripe.Charge).refunds : undefined;
      const chargeRefunds = chargeRefundsList?.data ?? [];
      let allRefunds: Stripe.Refund[] = chargeRefunds;
      let refundListComplete = !isDispute && !chargeRefundsList?.has_more;

      // Fetch ALL refunds when Stripe truncates or omits charge.refunds so non-cashback refunds are never missed (HOCH-01).
      if (
        !isDispute &&
        (chargeRefundsList?.has_more === true ||
          (chargeRefunds.length === 0 && refundAmountCents > 0)) &&
        !shouldUseMockStripe() &&
        paymentIntentId
      ) {
        const stripe = getStripeClient();
        const fetched: Stripe.Refund[] = [];
        let startingAfter: string | undefined;
        let hasMore = true;
        for (let page = 0; page < 50 && hasMore; page++) {
          const list = await stripe.refunds.list({
            payment_intent: paymentIntentId,
            limit: 100,
            ...(startingAfter ? { starting_after: startingAfter } : {}),
          });
          fetched.push(...list.data);
          hasMore = Boolean(list.has_more) && list.data.length > 0;
          if (hasMore) {
            startingAfter = list.data[list.data.length - 1].id;
          }
        }
        allRefunds = fetched;
        refundListComplete = !hasMore && fetched.length > 0;
      }

      await db.transaction(async (tx) => {
        const invoicesToClawback = new Map<
          string,
          { id: string; provider: InvoiceProvider; kind: InvoiceKind; externalId: string }
        >();
        const targetInvoiceStatus = isDispute ? "disputed" : "refunded";

        // 1. Check direct invoice match by object ID or paymentIntentId.
        const possibleExternalIds = [obj.id, paymentIntentId].filter(
          (v): v is string => Boolean(v)
        );
        for (const extId of possibleExternalIds) {
          const matchedInvoices = await tx
            .select({
              id: invoices.id,
              provider: invoices.provider,
              kind: invoices.kind,
              externalId: invoices.externalId,
            })
            .from(invoices)
            .where(eq(invoices.externalId, extId));
          for (const inv of matchedInvoices) {
            invoicesToClawback.set(inv.id, inv);
          }
        }

        // 2. Check linked LIM monthly charges with FOR UPDATE lock & delta-only clawback ([RT-K03]).
        if (paymentIntentId) {
          const limCharges = await tx
            .select()
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.stripePaymentIntentId, paymentIntentId),
                eq(ledgerEntries.type, "lim_monthly_charge")
              )
            )
            .for("update");

          for (const charge of limCharges) {
            const existingAdjustments = await tx
              .select()
              .from(ledgerEntries)
              .where(
                and(
                  eq(ledgerEntries.pactId, charge.pactId),
                  eq(ledgerEntries.stripePaymentIntentId, paymentIntentId),
                  inArray(ledgerEntries.type, ["refund", "dispute_clawback"]),
                  inArray(ledgerEntries.status, ["settled", "pending"])
                )
              );

            const tieByExternalRef = new Map<string, typeof ledgerEntries.$inferSelect>();
            const tieById = new Map<string, typeof ledgerEntries.$inferSelect>();
            const tieByStripeRefundId = new Map<string, typeof ledgerEntries.$inferSelect>();
            const reconciledTieIds = new Set<string>();
            let alreadyAccountedPrincipal = 0;

            for (const adj of existingAdjustments) {
              if (adj.status === "settled") {
                alreadyAccountedPrincipal += Math.max(0, Math.trunc(adj.principalAmountCents));
              }
              if (adj.type === "refund" && adj.externalRef?.startsWith("tie_refund:")) {
                tieByExternalRef.set(adj.externalRef, adj);
                tieById.set(adj.id, adj);
                const meta = adj.metaJson as (LedgerMetadata & { stripeRefundId?: string }) | null;
                if (meta?.stripeRefundId) tieByStripeRefundId.set(meta.stripeRefundId, adj);
                if (meta?.refundId) tieByStripeRefundId.set(meta.refundId, adj);
              }
            }

            // Reconcile Stripe refund objects against existing tie_refund rows (both settled & pending) ([RT-K03-B]).
            let allMatchExistingTieRefund = false;
            if (!isDispute && allRefunds.length > 0 && refundListComplete) {
              allMatchExistingTieRefund = true;
              for (const r of allRefunds) {
                const matchedTie =
                  (typeof r.metadata?.externalRef === "string"
                    ? tieByExternalRef.get(r.metadata.externalRef)
                    : undefined) ??
                  (typeof r.metadata?.ledgerRowId === "string"
                    ? tieById.get(r.metadata.ledgerRowId)
                    : undefined) ??
                  tieByStripeRefundId.get(r.id);

                if (!matchedTie) {
                  allMatchExistingTieRefund = false;
                  continue;
                }

                if (
                  matchedTie.status === "pending" &&
                  !reconciledTieIds.has(matchedTie.id) &&
                  r.status !== "failed" &&
                  r.status !== "canceled"
                ) {
                  const prevMeta = (matchedTie.metaJson ?? {}) as LedgerMetadata & {
                    stripeRefundId?: string;
                  };
                  await tx
                    .update(ledgerEntries)
                    .set({
                      status: "settled",
                      metaJson: {
                        ...prevMeta,
                        refundId: r.id,
                        stripeRefundId: r.id,
                      } as LedgerMetadata,
                      updatedAt: now,
                    })
                    .where(eq(ledgerEntries.id, matchedTie.id));

                  reconciledTieIds.add(matchedTie.id);
                  alreadyAccountedPrincipal += Math.max(
                    0,
                    Math.trunc(matchedTie.principalAmountCents)
                  );
                  tieByStripeRefundId.set(r.id, { ...matchedTie, status: "settled" });
                }
              }
            }

            let deltaPrincipal = 0;
            if (!allMatchExistingTieRefund) {
              // Only claw back the lim_fee invoice when not strictly principal-only tie refunds ([RT-K03-C]).
              const feeInvoices = await tx
                .select({
                  id: invoices.id,
                  provider: invoices.provider,
                  kind: invoices.kind,
                  externalId: invoices.externalId,
                })
                .from(invoices)
                .where(eq(invoices.externalId, `lim_fee_${charge.id}`));
              for (const inv of feeInvoices) {
                invoicesToClawback.set(inv.id, inv);
              }

              const chargePrincipal = Math.max(0, Math.trunc(charge.principalAmountCents));
              const chargeFee = Math.max(0, Math.trunc(charge.feeAmountCents));
              const chargeTotal = chargePrincipal + chargeFee;

              // Allocate partial non-tie refunds fee-first so fee-only refunds deduct 0 from principal ([RT-K03-C]).
              const targetPrincipal =
                !isDispute && refundAmountCents < chargeTotal
                  ? Math.max(0, Math.min(chargePrincipal, refundAmountCents - chargeFee))
                  : Math.min(chargePrincipal, refundAmountCents);

              deltaPrincipal = Math.max(0, targetPrincipal - alreadyAccountedPrincipal);

              if (deltaPrincipal > 0) {
                const insertedClawback = await tx
                  .insert(ledgerEntries)
                  .values({
                    pactId: charge.pactId,
                    userId: charge.userId,
                    type: isDispute ? "dispute_clawback" : "refund",
                    amountCents: deltaPrincipal,
                    principalAmountCents: deltaPrincipal,
                    feeAmountCents: 0,
                    currency: charge.currency,
                    status: "settled",
                    stripePaymentIntentId: paymentIntentId,
                    externalRef: `stripe_event:${event.id}:${charge.id}`,
                    metaJson: isDispute
                      ? { disputeId: obj.id }
                      : { refundId: obj.id },
                  })
                  .onConflictDoNothing()
                  .returning({ id: ledgerEntries.id });

                if (insertedClawback.length === 0) {
                  deltaPrincipal = 0;
                }
              }
            }

            if (isDispute) {
              await tx
                .update(ledgerEntries)
                .set({ status: "disputed", updatedAt: now })
                .where(eq(ledgerEntries.id, charge.id));
            } else if (
              charge.status !== "disputed" &&
              alreadyAccountedPrincipal + deltaPrincipal >= charge.principalAmountCents
            ) {
              await tx
                .update(ledgerEntries)
                .set({ status: "refunded", updatedAt: now })
                .where(eq(ledgerEntries.id, charge.id));
            }
          }
        }

        // 3. Mark matched invoices refunded/disputed, revoke Season Pass ([RT-H03]) / Commitment Pass, and claw back even `"payable"` commissions ([K-08]).
        for (const inv of invoicesToClawback.values()) {
          if (isCommitmentPassInvoiceKind(inv.kind) && !isDispute && allRefunds.length > 0 && refundListComplete) {
            // Cross-check against both `cb_payout:*` metadata and persisted cashback payout refundRefs (HOCH-01).
            const knownRefundRefs = new Set<string>();
            const linkedPasses = await tx
              .select({ id: commitmentPasses.id })
              .from(commitmentPasses)
              .where(
                and(
                  eq(commitmentPasses.provider, inv.provider),
                  eq(commitmentPasses.externalPaymentId, inv.externalId)
                )
              );

            if (linkedPasses.length > 0) {
              const cashbackEvents = await tx
                .select({ metaJson: commitmentCashbackEvents.metaJson })
                .from(commitmentCashbackEvents)
                .where(
                  and(
                    inArray(
                      commitmentCashbackEvents.commitmentPassId,
                      linkedPasses.map((p) => p.id)
                    ),
                    eq(commitmentCashbackEvents.eventType, "cashback_payout")
                  )
                );

              for (const ev of cashbackEvents) {
                const ref = (ev.metaJson as Record<string, unknown> | null)?.refundRef;
                if (typeof ref === "string" && ref.trim().length > 0) {
                  knownRefundRefs.add(ref.trim());
                }
              }
            }

            const isCashbackOnlyRefund = allRefunds.every(
              (r) =>
                (typeof r.metadata?.externalRef === "string" &&
                  r.metadata.externalRef.startsWith("cb_payout:")) ||
                knownRefundRefs.has(r.id)
            );
            if (isCashbackOnlyRefund) {
              continue;
            }
          }

          await tx
            .update(invoices)
            .set({ status: targetInvoiceStatus })
            .where(eq(invoices.id, inv.id));

          if (
            (inv.kind === "season_pass_solo" || inv.kind === "season_pass_group") &&
            inv.provider !== "stripe_lim_fee"
          ) {
            await tx
              .update(users)
              .set({
                seasonPassTier: "none",
                seasonPassExpiresAt: null,
                seasonPassExternalId: null,
                seasonPassProvider: null,
                updatedAt: now,
              })
              .where(
                and(
                  eq(users.seasonPassExternalId, inv.externalId),
                  eq(users.seasonPassProvider, inv.provider)
                )
              );
          }

          if (isCommitmentPassInvoiceKind(inv.kind)) {
            await refundCommitmentPassByInvoiceTx(tx, {
              provider: inv.provider,
              externalId: inv.externalId,
              now,
            });
          }

          await clawbackReferralCommissionForInvoice(tx, inv.id, now);
        }
      });

      return NextResponse.json({ ok: true });
    }

    if (event.type === "account.updated") {
      const account = event.data.object as Stripe.Account;
      if (account.id) {
        await db
          .update(users)
          .set({
            stripeConnectPayoutsEnabled: Boolean(account.payouts_enabled),
            updatedAt: now,
          })
          .where(eq(users.stripeConnectAccountId, account.id));
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true, ignored: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
