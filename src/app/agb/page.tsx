import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, CheckCircle2, FileText, Users } from "lucide-react";
import { formatLegalValue, getConfig } from "@/lib/config";
import { formatMoney } from "@/lib/format";
import { getServerI18n } from "@/lib/i18n/server";
import { LegalPageFrame } from "@/components/LegalPageFrame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "AGB · Terms & Conditions",
  description:
    "Clean B2C Terms separating Self-Hosted MIT, EZ-Mode, Season Pass via MoR, and optional LIM without void drop-off penalties.",
};

export default async function AgbPage() {
  const { locale, t } = await getServerI18n();
  const config = getConfig();
  const isDe = locale === "de";

  const soloPrice = formatMoney(config.stripe.soloPassPriceEurCents, "EUR", locale);
  const groupPrice = formatMoney(config.stripe.groupPassPriceEurCents, "EUR", locale);
  const commitmentFee = formatMoney(config.commitmentPassServiceFeeCents, "EUR", locale);
  const morLabel =
    config.morProvider === "paddle"
      ? "Paddle.com Market Ltd."
      : config.morProvider === "stripe_managed"
        ? "Stripe Managed Payments"
        : isDe
          ? "Mock-Provider (nur Test/Self-Hosted)"
          : "Mock Provider (test/self-hosted only)";

  return (
    <LegalPageFrame
      locale={locale}
      badge="B2C · § 312j / § 312k / § 309 BGB"
      title={t.legal.agbTitle}
      subtitle={
        isDe
          ? "Klare, verbraucherfreundliche Vertragsbedingungen — ohne unwirksame Vertragsstrafen nach § 309 Nr. 5/6 BGB und mit strikter Trennung der Betriebsmodelle."
          : "Clear, consumer-friendly B2C terms separating each operating mode, without void § 309 Nr. 5/6 BGB drop-off penalties."
      }
    >
      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <FileText className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "1. Geltungsbereich, Vertragspartner & Mindestalter (18+)"
              : "1. Scope, Contracting Partner & Minimum Age (18+)"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe ? (
            <>
              Diese AGB gelten für Verträge über die Nutzung der Hosted-Plattform LOCKDIN mit{" "}
              <strong className="text-[var(--text-primary)]">{formatLegalValue(config.legal.companyName)}</strong>{" "}
              ({formatLegalValue(config.legal.address)}). Bei Bestellungen von Season Passes und
              Commitment Cashback Passes über einen Merchant of Record ({morLabel}) ist dieser der
              unmittelbare Vertragspartner für den Zahlungs- und Abrechnungsvorgang.
            </>
          ) : (
            <>
              These Terms govern use of the hosted LOCKDIN platform operated by{" "}
              <strong className="text-[var(--text-primary)]">{formatLegalValue(config.legal.companyName)}</strong>{" "}
              ({formatLegalValue(config.legal.address)}). For Season Pass and Commitment Cashback
              Pass orders processed via a Merchant of Record ({morLabel}), that MoR acts as the
              direct contracting seller for payment and statutory invoicing.
            </>
          )}
        </p>
        <p className="text-[var(--text-primary)] font-medium">
          {isDe
            ? "Mindestalter: Die Registrierung und Teilnahme an Pacts ist ausschließlich volljährigen, unbeschränkt geschäftsfähigen natürlichen Personen ab 18 Jahren gestattet."
            : "Minimum age: Registration and participation in pacts is strictly limited to legally competent natural persons aged 18 or older."}
        </p>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-4">
        <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
          {isDe ? "2. Klare Trennung der Betriebs- & Vertragsmodelle" : "2. Service Tiers & Operating Modes"}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="surface-elevated p-4 flex flex-col gap-2">
            <span className="font-mono-num text-[11px] font-bold text-[var(--accent-volt-text)]">
              (A) SELF-HOSTED · MIT
            </span>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
              {isDe ? "Kostenlose Open-Source-Software" : "Free Open-Source Software"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isDe
                ? "Unter der MIT-Lizenz kostenlos nutzbar und eigenverantwortlich auf eigener Infrastruktur betreibbar. Es entsteht kein Vertragsverhältnis mit dem Betreiber der Hosted-Instanz."
                : "Licensed free under the MIT License for self-hosting on your own infrastructure. No contractual relationship is formed with the hosted platform operator."}
            </p>
          </div>

          <div className="surface-elevated p-4 flex flex-col gap-2">
            <span className="font-mono-num text-[11px] font-bold text-[var(--accent-volt-text)]">
              (B) HOSTED EZ-MODE
            </span>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
              {isDe ? "Kostenloses P2P-Tracking ohne Verwahrung" : "Free P2P Tracking (Zero Custody)"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isDe
                ? "Dauerhaft kostenlos. Etwaige Geldausgleiche erfolgen ausschließlich privat unter Erwachsenen außerhalb der Plattform. LOCKDIN verwahrt kein Geld, erhebt 0 % Gebühr und führt keine Transfers aus."
                : "Free to use. Any peer settlements happen strictly privately between adults off-platform. LOCKDIN holds zero funds, charges 0% fee, and executes no transfers."}
            </p>
          </div>

          <div className="surface-elevated p-4 flex flex-col gap-2">
            <span className="font-mono-num text-[11px] font-bold text-[var(--accent-volt-text)]">
              (C) HOSTED SEASON PASS
            </span>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
              {isDe ? "Solo & Gruppen-Jahrespass (MoR)" : "Solo & Group Annual Pass (MoR)"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isDe ? (
                <>
                  Solo <strong className="font-mono-num text-[var(--text-primary)]">{soloPrice}/Jahr</strong> brutto inkl. MwSt., Gruppe{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">{groupPrice}/Jahr</strong> brutto inkl. MwSt. (bis zu 8 eindeutige Gäste pro Laufzeit). Abrechnung über Merchant of Record ({morLabel}), der allein die gesetzliche Rechnung ausstellt (keine Doppelrechnung nach § 14c UStG).
                </>
              ) : (
                <>
                  Solo <strong className="font-mono-num text-[var(--text-primary)]">{soloPrice}/year</strong> gross incl. VAT, Group{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">{groupPrice}/year</strong> gross incl. VAT (up to 8 unique guests per pass period). Sold via Merchant of Record ({morLabel}), which issues the sole statutory tax receipt (no duplicate § 14c UStG invoice).
                </>
              )}
            </p>
          </div>

          <div className="surface-elevated p-4 flex flex-col gap-2 border-[var(--accent-orange-border)]">
            <span className="font-mono-num text-[11px] font-bold text-[var(--accent-orange)]">
              (D) LOCKED-IN-MODE (LIM) · {config.enableLimP2pPots ? "ACTIVE" : "GATED"}
            </span>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
              {isDe ? "Optionale monatliche Strafabrechnung" : "Optional Monthly Penalty Billing"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isDe ? (
                <>
                  Nur verfügbar nach rechtlicher/regulatorischer Freigabe (Feature-Flag:{" "}
                  <code className="font-mono-num">ENABLE_LIM_P2P_POTS</code>). Für Phase-2-LIM-Pots
                  erfolgt die Geldverwahrung ausschließlich über regulierte EU-Escrow-Partner
                  (z. B. <strong className="text-[var(--text-primary)]">Mangopay S.A.</strong> oder{" "}
                  <strong className="text-[var(--text-primary)]">Lemonway SAS</strong>) in getrennten
                  Treuhand-Wallets mit verpflichtender KYC-Prüfung vor Auszahlungen. Monatliche
                  Abrechnung, hartes Monats-Cap (Standard 200 €, 10–1.000 €),{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">{config.platformLimFeePct} %</strong> Servicegebühr (inkl. gesetzl. USt., vor Bestellung nach § 312j BGB ausgewiesen) und{" "}
                  <strong className="text-[var(--text-primary)]">7–14 Tage Nachfrist</strong> mit Erinnerungs-E-Mail vor Verzug. Realized-Pot-Prinzip: Ausgezahlt werden ausschließlich tatsächlich beglichene Hauptbeträge.
                </>
              ) : (
                <>
                  Available strictly where regulatory clearance and feature flag (
                  <code className="font-mono-num">ENABLE_LIM_P2P_POTS</code>) are enabled. Phase-2
                  LIM pots use regulated EU escrow partners (e.g.,{" "}
                  <strong className="text-[var(--text-primary)]">Mangopay S.A.</strong> or{" "}
                  <strong className="text-[var(--text-primary)]">Lemonway SAS</strong>) with segregated escrow
                  wallets and mandatory KYC verification prior to payouts. Monthly billing cadence,
                  hard monthly cap (default €200, €10–€1,000),{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">{config.platformLimFeePct}%</strong> platform service fee (incl. statutory VAT, disclosed per § 312j BGB before order), and a{" "}
                  <strong className="text-[var(--text-primary)]">7–14 day grace period</strong> with email reminder before default. Realized-pot rule: payouts distribute only actually settled principal.
                </>
              )}
            </p>
          </div>

          <div className="surface-elevated p-4 flex flex-col gap-2 md:col-span-2 border-[var(--accent-volt-border)]">
            <span className="font-mono-num text-[11px] font-bold text-[var(--accent-volt-text)]">
              (E) COMMITMENT CASHBACK PASS (SOLO) ·{" "}
              {config.enableCommitmentCashbackPass ? "ACTIVE" : "GATED"}
            </span>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
              {isDe
                ? "IRON 100 € · TITANIUM 200 € · OBSIDIAN 300 € (Bedingter Leistungsrabatt)"
                : "IRON €100 · TITANIUM €200 · OBSIDIAN €300 (Conditional Performance Rebate)"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isDe ? (
                <>
                  Nur verfügbar, sofern das Freigabe-Flag{" "}
                  <code className="font-mono-num">ENABLE_COMMITMENT_CASHBACK_PASS</code> nach
                  abschließender steuer- und aufsichtsrechtlicher Prüfung (§ 17 UStG / KWG)
                  aktiviert ist. Bruttopreise inkl. gesetzlicher MwSt.:{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">IRON 100 €</strong>,{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">TITANIUM 200 €</strong>,{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">OBSIDIAN 300 €</strong>. Darin
                  enthalten ist jeweils ein fester, nicht erstattungsfähiger Jahres-Service-Anteil
                  von <strong className="font-mono-num text-[var(--text-primary)]">{commitmentFee}</strong>{" "}
                  inkl. MwSt. Der verbleibende Betrag stellt einen{" "}
                  <strong className="text-[var(--text-primary)]">
                    bedingten Leistungsrabatt / eine Rückerstattung ausschließlich an denselben
                    Kunden
                  </strong>{" "}
                  dar, der über 13 aufeinanderfolgende 4-Wochen-Blöcke (52 Wochen Laufzeit, keine
                  automatische Verlängerung) freigeschaltet wird, sofern in jeder Woche des Blocks
                  mindestens <strong className="text-[var(--text-primary)]">3×/Woche</strong> ein echter
                  Nachweis (Live-Foto oder Hevy-/Strava-/iOS-API-Sync mit Foto;{" "}
                  <strong className="text-[var(--text-primary)]">kein manueller Check-in</strong>, 0 Freezes,
                  0 Krankentage, 0 Flex-Credits) erbracht wird. Es handelt sich ausdrücklich um{" "}
                  <strong className="text-[var(--text-primary)]">
                    keinen P2P-Pot, keine Geldanlage, keine Verzinsung und kein Gewinnspiel
                  </strong>
                  . Eine Auszahlung erfolgt niemals über den Kaufpreis abzüglich des festen
                  Service-Anteils hinaus. Bei Widerruf (§ 356 Abs. 4 BGB) oder Vertragskündigung
                  (§ 312k BGB) fallen keinerlei pauschale Vertragsstrafen an.
                </>
              ) : (
                <>
                  Available strictly where{" "}
                  <code className="font-mono-num">ENABLE_COMMITMENT_CASHBACK_PASS</code> is enabled
                  following final tax and regulatory sign-off (§ 17 UStG / KWG). Gross prices incl.
                  statutory VAT:{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">IRON €100</strong>,{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">TITANIUM €200</strong>,{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">OBSIDIAN €300</strong>. Each pass
                  includes a fixed, non-refundable annual service fee of{" "}
                  <strong className="font-mono-num text-[var(--text-primary)]">{commitmentFee}</strong> incl.
                  VAT. The remaining portion is strictly a{" "}
                  <strong className="text-[var(--text-primary)]">
                    conditional performance rebate refunded exclusively to the same customer
                  </strong>{" "}
                  across 13× 4-week blocks (52-week fixed term, no auto-renewal), earned only by
                  logging at least <strong className="text-[var(--text-primary)]">3×/week</strong> real proof
                  (live photo or Hevy/Strava/iOS sync + photo;{" "}
                  <strong className="text-[var(--text-primary)]">no manual check-ins</strong>, zero freezes,
                  zero sick credits, zero flex credits). This is expressly{" "}
                  <strong className="text-[var(--text-primary)]">
                    not a P2P pot, not an investment product, pays zero interest, and is not a
                    wager
                  </strong>
                  . Cashback refunds can never exceed gross price minus the fixed service fee. Zero
                  drop-off penalties apply on withdrawal (§ 356 Abs. 4 BGB) or cancellation
                  (§ 312k BGB).
                </>
              )}
            </p>
          </div>
        </div>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3 border-[var(--accent-volt-border)]">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <CheckCircle2 className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "3. Keine unwirksamen Vertragsstrafen (§ 309 Nr. 5/6 BGB) & freie Löschung"
              : "3. No Void Drop-Off Penalties (§ 309 Nr. 5/6 BGB) & Free Erasure"}
          </h2>
        </div>
        <ul className="list-disc pl-5 flex flex-col gap-2 text-[var(--text-secondary)]">
          <li>
            {isDe ? (
              <>
                Es werden keinerlei pauschale Ausstiegs-, Abbruch- oder Vertragsstrafen erhoben (
                <code className="font-mono-num text-[var(--text-primary)]">dropOffFeeCents = 0</code>).
              </>
            ) : (
              <>
                No contractual drop-off, early-exit, or liquidated penalties are ever charged (
                <code className="font-mono-num text-[var(--text-primary)]">dropOffFeeCents = 0</code>).
              </>
            )}
          </li>
          <li>
            {isDe
              ? "Die Löschung des Nutzerkontos gemäß Art. 17 DSGVO ist jederzeit kostenlos und strikt unabhängig von etwaigen laufenden Zahlungs- oder Kündigungsverfahren."
              : "Account deletion under Art. 17 GDPR is always free and strictly independent of any contract cancellation or billing state."}
          </li>
          <li>
            {isDe
              ? "Zahlungsausfälle im optionalen LIM-Modus durchlaufen immer zunächst die vereinbarte Nachfrist von 7–14 Tagen (168–336 Std.) inklusive Erinnerung per E-Mail."
              : "Any failed payment in optional LIM mode always enters the agreed 7–14 day (168–336h) grace period with an email reminder first."}
          </li>
        </ul>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Users className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "4. Creator-Referral-Programm (§ 5a Abs. 4 UWG)"
              : "4. Creator Referral Program (§ 5a Abs. 4 UWG)"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Teilnehmer erhalten eine Provision von 50 % ausschließlich auf den echten Netto-Season-Pass-Erlös (nach Abzug von Umsatzsteuer und Merchant-of-Record-Gebühren) sowie beim Commitment Cashback Pass ausschließlich auf den fixen Netto-Service-Anteil (0 % Provision auf den bedingten Cashback-Betrag und 0 % auf Workout-Straf-Pots). Provisionen unterliegen einer 30-tägigen Sperrfrist und werden bei Widerruf, Erstattung oder Rückbuchung automatisch storniert (Clawback). Selbstempfehlungen sind unzulässig. Wer Referral-Links öffentlich bewirbt, ist gemäß § 5a Abs. 4 UWG gesetzlich verpflichtet, Beiträge klar als „Anzeige“ oder „Werbung“ zu kennzeichnen."
            : "Participants earn a 50% commission strictly on true net Season Pass revenue (after VAT and Merchant of Record fees) and, for Commitment Cashback Passes, strictly on the fixed net service-fee component (0% commission on cashback principal and 0% on workout penalty pots). Commissions are subject to a 30-day hold period and automatic clawback upon refund, withdrawal, or chargeback. Self-referrals are prohibited. Anyone sharing referral links publicly must clearly disclose commercial intent as 'Ad' / 'Advertisement' (DE: 'Anzeige' / 'Werbung') under § 5a Abs. 4 UWG."}
        </p>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-orange)]">
          <AlertCircle className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "5. Kündigung (§ 312k BGB), Widerrufsrecht (§ 356 Abs. 4 BGB) & Haftung"
              : "5. Cancellation (§ 312k BGB), Withdrawal (§ 356 Abs. 4 BGB) & Liability"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Verbrauchern steht für kostenpflichtige Verträge ein gesetzliches 14-tägiges Widerrufsrecht zu (Einzelheiten in der Widerrufsbelehrung). Verträge können jederzeit über den zweistufigen Kündigungsbutton („Verträge hier kündigen“) beendet werden. Eine Bestätigung erfolgt unverzüglich auf einem dauerhaften Datenträger (§ 312f / § 312k Abs. 6 BGB)."
            : "Consumers enjoy a statutory 14-day right of withdrawal for paid contracts (see Withdrawal page). Contracts can be terminated anytime via the two-step cancellation flow ('Cancel contracts here'), with immediate durable-medium confirmation (§ 312f / § 312k Abs. 6 BGB)."}
        </p>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Haftung: Wir haften unbeschränkt für Vorsatz, grobe Fahrlässigkeit sowie bei Verletzung von Leben, Körper oder Gesundheit. Bei leicht fahrlässiger Verletzung wesentlicher Vertragspflichten (Kardinalpflichten) ist die Haftung auf den vertragstypischen, vorhersehbaren Schaden begrenzt. Zwingende gesetzliche Verbraucherrechte bleiben unberührt (§ 309 Nr. 7 BGB)."
            : "Liability: We are fully liable for intent, gross negligence, and injury to life, body, or health. For slight negligence affecting essential contractual duties, liability is limited to foreseeable, typical damages. Mandatory statutory consumer protection rights remain unaffected (§ 309 Nr. 7 BGB)."}
        </p>
        <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
          <Link href="/cancel" className="text-[var(--accent-orange)] hover:underline">
            {t.footer.cancelContracts} →
          </Link>
          <Link href="/widerruf" className="text-[var(--accent-volt-text)] hover:underline">
            {t.footer.widerruf} →
          </Link>
        </div>
      </section>
    </LegalPageFrame>
  );
}
