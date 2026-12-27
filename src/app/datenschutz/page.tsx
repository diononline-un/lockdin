import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Database, Globe, Lock, ShieldCheck, Trash2, UserCheck } from "lucide-react";
import { formatLegalValue, getConfig } from "@/lib/config";
import { getServerI18n } from "@/lib/i18n/server";
import { LegalPageFrame } from "@/components/LegalPageFrame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Datenschutz · Privacy Policy",
  description:
    "GDPR Art. 13/14 privacy policy covering legal bases, Art. 9 consent, USA transfers, retention periods, and rights.",
};

export default async function DatenschutzPage() {
  const { locale, t } = await getServerI18n();
  const config = getConfig();
  const { legal } = config;
  const isDe = locale === "de";

  const retentionRows = isDe
    ? [
        { item: "Anmelde-Sessions (Cookie lockdin_session)", period: "30 Tage (oder bis Logout)", basis: "Art. 6 Abs. 1 lit. b / f DSGVO" },
        { item: "Einmal-Codes / OTP (Passwort-Reset, Telefon-Check)", period: "10 Minuten (danach ungültig)", basis: "Art. 6 Abs. 1 lit. b / f DSGVO" },
        { item: "SMS-Rate-Limit-Hashes (toNumberHash)", period: "24 Std. aktiv; Missbrauchslog max. 90 Tage", basis: "Art. 6 Abs. 1 lit. f DSGVO" },
        { item: "IP-Hashes (ipHash, SHA-256) für CSRF/Rate-Limits", period: "24 Std. – 30 Tage (Bestellprotokoll: 3 J.)", basis: "Art. 6 Abs. 1 lit. c / f DSGVO" },
        { item: "E-Mail-Bestätigungsnachweise (bodyHash, § 312f BGB)", period: "3 Jahre (gesetzliche Verjährungsfrist)", basis: "Art. 6 Abs. 1 lit. c / f DSGVO" },
        { item: "Steuerliche Rechnungen, MoR-Belege & Buchungsledger", period: "10 Jahre (§ 147 AO, § 257 HGB)", basis: "Art. 6 Abs. 1 lit. c DSGVO" },
        { item: "Commitment Cashback Pass Buchungs- & Rückerstattungsnachweise (inkl. Block-Events)", period: "10 Jahre (§ 147 AO, § 257 HGB)", basis: "Art. 6 Abs. 1 lit. c DSGVO" },
        { item: "Check-in-Fotos, Spiegelfotos, Notizen, Name, Telefon, API-Tokens", period: "Sofortige endgültige Löschung bei Art.-17-Löschung", basis: "Art. 17 DSGVO (kostenlos)" },
        { item: "Externe PSP-KYC-/AML-Daten (Mangopay / Lemonway) nach Löschung von users.escrow*", period: "5–10 Jahre (eigenständige PSP-Aufbewahrung nach AML/GwG)", basis: "Art. 6 Abs. 1 lit. c DSGVO / GwG" },
      ]
    : [
        { item: "Login sessions (lockdin_session cookie)", period: "30 days (or until logout)", basis: "Art. 6(1)(b) / (f) GDPR" },
        { item: "One-time codes / OTP (password reset, phone verify)", period: "10 minutes (invalidated after use)", basis: "Art. 6(1)(b) / (f) GDPR" },
        { item: "SMS rate-limit hashes (toNumberHash)", period: "24h active limit; abuse log max. 90 days", basis: "Art. 6(1)(f) GDPR" },
        { item: "IP hashes (ipHash, SHA-256) for security/rate limits", period: "24h – 30 days (order proof: 3 yrs)", basis: "Art. 6(1)(c) / (f) GDPR" },
        { item: "Email confirmation proofs (bodyHash, § 312f BGB)", period: "3 years (statutory limitation period)", basis: "Art. 6(1)(c) / (f) GDPR" },
        { item: "Tax invoices, MoR receipts & statutory payment ledger", period: "10 years (§ 147 AO, § 257 HGB)", basis: "Art. 6(1)(c) GDPR" },
        { item: "Commitment Cashback Pass accounting & rebate payout ledger (incl. block events)", period: "10 years (§ 147 AO, § 257 HGB)", basis: "Art. 6(1)(c) GDPR" },
        { item: "Check-in photos, mirror snapshots, notes, display name, phone, integrations", period: "Immediate permanent erasure on Art. 17 deletion", basis: "Art. 17 GDPR (always free)" },
        { item: "External PSP KYC/AML records (Mangopay / Lemonway) after users.escrow* erasure", period: "5–10 years (independent PSP statutory AML/GwG retention)", basis: "Art. 6(1)(c) GDPR / AML laws" },
      ];

  const processors = isDe
    ? [
        { name: "Stripe Payments Europe / Stripe, Inc.", purpose: "Zahlungsmethoden, Connect-Auszahlungen & optional Stripe Managed Payments (MoR)", transfer: "USA: EU-US Data Privacy Framework (DPF) & EU-Standardvertragsklauseln (SCCs)" },
        { name: "Mangopay S.A. (Luxemburg, EU)", purpose: "Regulierte EU-Treuhand-Wallets, KYC-Verifizierung & Auszahlungen für Phase-2-LIM-Pots (Art. 6 Abs. 1 lit. b & c DSGVO / GwG); eigenständige AML-/GwG-Aufbewahrung von 5–10 Jahren auch nach Art.-17-Löschung von users.escrow*", transfer: "Innerhalb der EU (Luxemburg — kein Drittlandtransfer)" },
        { name: "Lemonway SAS (Paris, Frankreich, EU)", purpose: "Alternativer regulierter EU-Escrow-/Zahlungsdienstleister für Treuhandkonten & KYC-Prüfung (Art. 6 Abs. 1 lit. b & c DSGVO / GwG); eigenständige AML-/GwG-Aufbewahrung von 5–10 Jahren auch nach Art.-17-Löschung von users.escrow*", transfer: "Innerhalb der EU (Frankreich — kein Drittlandtransfer)" },
        { name: "Paddle.com Market Ltd.", purpose: "Merchant of Record für Hosted Season Passes (Solo/Gruppe) und Commitment Cashback Passes (bei MOR_PROVIDER=paddle), Rechnungsstellung & USt-Abführung (kein Lemon Squeezy)", transfer: "UK Angemessenheitsbeschluss / USA: DPF & SCCs" },
        { name: "Twilio Inc. / seven.io GmbH", purpose: "SMS-OTP-Verifizierung & freiwillige Dringlichkeits-SMS (nur falls konfiguriert)", transfer: "seven.io: DE/EU · Twilio (USA): DPF & SCCs" },
        { name: "Resend Inc. / SMTP-Anbieter", purpose: "Transaktionale E-Mails, Bestätigungen auf dauerhaftem Datenträger (§ 312f/§ 312k BGB)", transfer: "USA (Resend): DPF & SCCs · eigener SMTP je nach Host" },
        { name: "Strava Inc. / Hevy", purpose: "Freiwilliger, vom Nutzer angestoßener Trainings-Sync (OAuth / API-Schlüssel verschlüsselt)", transfer: "USA: SCCs / DPF gemäß Anbieterangaben" },
        { name: "S3-kompatibler Objektspeicher (optional)", purpose: "Speicherung von EXIF-bereinigten Check-in- & Spiegelfotos (nur bei STORAGE_DRIVER=s3)", transfer: "Standardregion eu-central-1 (EU) bzw. Betreiber-Endpunkt" },
      ]
    : [
        { name: "Stripe Payments Europe / Stripe, Inc.", purpose: "Payment methods, Connect payouts & optional Stripe Managed Payments (MoR)", transfer: "USA: EU-US Data Privacy Framework (DPF) & EU Standard Contractual Clauses (SCCs)" },
        { name: "Mangopay S.A. (Luxembourg, EU)", purpose: "Regulated EU escrow wallets, KYC verification & payouts for Phase-2 LIM pots (Art. 6(1)(b) & (c) GDPR / AML); independent 5–10 year AML/GwG statutory retention applies even after Art. 17 erasure of users.escrow*", transfer: "EU internal (Luxembourg — no third-country transfer)" },
        { name: "Lemonway SAS (Paris, France, EU)", purpose: "Alternative regulated EU escrow/payment institution for segregated wallets & KYC (Art. 6(1)(b) & (c) GDPR / AML); independent 5–10 year AML/GwG statutory retention applies even after Art. 17 erasure of users.escrow*", transfer: "EU internal (France — no third-country transfer)" },
        { name: "Paddle.com Market Ltd.", purpose: "Merchant of Record for Hosted Season Passes (Solo/Group) and Commitment Cashback Passes (when MOR_PROVIDER=paddle), receipts & VAT handling (never Lemon Squeezy)", transfer: "UK Adequacy Decision / USA: DPF & SCCs" },
        { name: "Twilio Inc. / seven.io GmbH", purpose: "SMS OTP verification & opt-in urgency SMS alerts (only when configured)", transfer: "seven.io: DE/EU · Twilio (USA): DPF & SCCs" },
        { name: "Resend Inc. / SMTP Provider", purpose: "Transactional emails & durable-medium confirmations (§ 312f / § 312k BGB)", transfer: "USA (Resend): DPF & SCCs · custom SMTP per operator" },
        { name: "Strava Inc. / Hevy", purpose: "Optional user-initiated workout sync (encrypted OAuth / API credentials)", transfer: "USA: SCCs / DPF per provider policy" },
        { name: "S3-Compatible Object Storage (optional)", purpose: "EXIF-stripped check-in & mirror photos (only when STORAGE_DRIVER=s3)", transfer: "Default region eu-central-1 (EU) or operator endpoint" },
      ];

  return (
    <LegalPageFrame
      locale={locale}
      badge="Art. 13, 14, 17, 20 DSGVO"
      title={t.legal.datenschutzTitle}
      subtitle={
        isDe
          ? "Umfassende Information über Art, Umfang, Zwecke, Rechtsgrundlagen, Drittlandtransfers und Speicherdauern der Datenverarbeitung bei LOCKDIN."
          : "Complete disclosure of purposes, legal bases, Art. 9 safeguards, USA third-country transfers, retention periods, and your GDPR rights."
      }
    >
      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <ShieldCheck className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe ? "1. Verantwortlicher (Art. 13 Abs. 1 lit. a DSGVO)" : "1. Controller (Art. 13(1)(a) GDPR)"}
          </h2>
        </div>
        <div className="surface-elevated p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)] block">
              {t.legal.companyLabel}
            </span>
            <span className="font-medium text-[var(--text-primary)]">{formatLegalValue(legal.companyName)}</span>
          </div>
          <div>
            <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)] block">
              {t.legal.emailLabel}
            </span>
            <span className="font-mono-num text-[var(--text-primary)] break-all">{formatLegalValue(legal.email)}</span>
          </div>
          <div className="sm:col-span-2">
            <span className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)] block">
              {t.legal.addressLabel}
            </span>
            <span className="text-[var(--text-primary)] whitespace-pre-line">{formatLegalValue(legal.address)}</span>
          </div>
        </div>
        {config.appMode === "selfhosted" && (
          <p className="text-xs text-[var(--text-secondary)]">
            {isDe
              ? "Self-Hosted-Modus: Bei Einsatz von lokalen Speichern und Mock-Providern verlassen keine Daten deinen eigenen Server."
              : "Self-hosted mode: When run with local storage and mock providers, no data leaves the operator's own server."}
          </p>
        )}
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Database className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "2. Verarbeitungszwecke & Rechtsgrundlagen"
              : "2. Processing Purposes & Legal Bases"}
          </h2>
        </div>
        <ul className="list-disc pl-5 flex flex-col gap-2 text-[var(--text-secondary)]">
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Vertragserfüllung (Art. 6 Abs. 1 lit. b DSGVO):" : "Contract performance (Art. 6(1)(b) GDPR):"}
            </strong>{" "}
            {isDe
              ? "Kontoregistrierung (ab 18 J.), Authentifizierung, Erstellung/Beitritt von Pacts, Wochenbewertung, Make-up-Konto, EZ-Tracking, Season-Pass- & Commitment-Cashback-Pass-Verwaltung (inkl. Block-Evaluation & Cashback-Rückerstattung) sowie optionaler LIM-Vertrag mit EU-Escrow-KYC."
              : "Account registration (18+), authentication, pact creation/joining, weekly evaluations, make-up bank, EZ tracking, Season Pass & Commitment Cashback Pass management (incl. block evaluation & cashback refunds), and optional LIM contracts with EU escrow KYC."}
          </li>
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Gesetzliche Pflichten (Art. 6 Abs. 1 lit. c DSGVO):" : "Legal obligations (Art. 6(1)(c) GDPR):"}
            </strong>{" "}
            {isDe
              ? "Handels- und steuerrechtliche Aufbewahrung (§ 147 AO, § 257 HGB), Bestell- und Button-Lösungs-Nachweise (§ 312j BGB), Kündigungsbestätigungen (§ 312k BGB) sowie dauerhafte Datenträger-Logs (§ 312f BGB)."
              : "Tax/commercial recordkeeping (§ 147 AO, § 257 HGB), § 312j BGB order proofs, § 312k BGB cancellation confirmations, and § 312f BGB durable-medium logs."}
          </li>
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO):" : "Legitimate interest (Art. 6(1)(f) GDPR):"}
            </strong>{" "}
            {isDe
              ? "Missbrauchs-, Betrugs- und CSRF-Schutz (Rate-Limits, gehashte IP-Adressen, Duplikat-Foto-SHA-256), Zeitzonen-Sperrfrist und Referral-Betrugsprävention (Card-Fingerprint-Hash ohne Klartext-Kartennummer)."
              : "Abuse, fraud, and CSRF prevention (rate limits, hashed IP addresses, photo SHA-256 deduplication), timezone cooldown protection, and referral anti-fraud checks (Stripe card fingerprint hash, never raw PAN)."}
          </li>
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Einwilligung (Art. 6 Abs. 1 lit. a & Art. 9 Abs. 2 lit. a DSGVO):" : "Explicit consent (Art. 6(1)(a) & Art. 9(2)(a) GDPR):"}
            </strong>{" "}
            {isDe
              ? "Optionale SMS-Alarme, Web-Push, öffentliches Bestenlisten-Opt-in, freiwilliges Wall-of-Shame-Opt-in sowie sämtliche optionalen Art.-9-sensiblen Funktionen."
              : "Optional SMS urgency alerts, web push notifications, public leaderboard opt-in, Wall of Shame opt-in, and all optional Art. 9 special-category features."}
          </li>
        </ul>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3 border-[var(--accent-volt-border)]">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Lock className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "3. Besondere Kategorien personenbezogener Daten (Art. 9 DSGVO)"
              : "3. Special Category Data & Neutral PAUSE / FLEX Masking (Art. 9 GDPR)"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Spiegel-Checkpoint-Fotos, optionale Krankmeldungen (sick_credit) und optionale Zyklus-/Erholungs-Pausen (flex) können Rückschlüsse auf die Gesundheit ermöglichen. Die Verarbeitung erfolgt ausschließlich nach ausdrücklicher Einwilligung gemäß Art. 9 Abs. 2 lit. a DSGVO."
            : "Mirror checkpoint photos, optional sick credits (sick_credit), and optional cycle/recovery pauses (flex) may imply health-related information. Processing occurs exclusively with your explicit Art. 9(2)(a) GDPR consent."}
        </p>
        <div className="surface-elevated p-4 text-sm text-[var(--text-primary)]">
          {isDe ? (
            <>
              <strong>Strikte Peer-Maskierung:</strong> Die Typen{" "}
              <code className="font-mono-num text-[var(--accent-volt-text)]">flex</code> und{" "}
              <code className="font-mono-num text-[var(--accent-volt-text)]">sick_credit</code> werden für alle anderen
              Pact-Mitglieder zu 100 % ununterscheidbar als neutrales{" "}
              <span className="font-mono-num font-bold text-[var(--accent-volt-text)]">PAUSE / FLEX</span> angezeigt.
              Private Gründe oder Notizen sowie fremde Ablehnungsgründe bei EZ-Abrechnungen werden niemals an Dritte offengelegt.
            </>
          ) : (
            <>
              <strong>Strict peer masking:</strong> Entries of type{" "}
              <code className="font-mono-num text-[var(--accent-volt-text)]">flex</code> and{" "}
              <code className="font-mono-num text-[var(--accent-volt-text)]">sick_credit</code> are 100% indistinguishable
              to all other pact members and displayed neutrally as{" "}
              <span className="font-mono-num font-bold text-[var(--accent-volt-text)]">PAUSE / FLEX</span>.
              Private reasons, notes, and foreign EZ settlement decline reasons are never exposed to peers.
            </>
          )}
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          {isDe
            ? "Einwilligungen können jederzeit in den Einstellungen widerrufen werden (Art. 7 Abs. 3 DSGVO). Alle hochgeladenen Fotos werden beim Upload automatisch von EXIF-/GPS-Metadaten bereinigt."
            : "Consent can be withdrawn at any time in Settings (Art. 7(3) GDPR). All uploaded photos automatically have EXIF/GPS metadata stripped on ingest."}
        </p>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Globe className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "4. Empfänger & Drittlandtransfers (USA)"
              : "4. Recipients & Third-Country Transfers (USA)"}
          </h2>
        </div>
        <div className="overflow-x-auto matrix-scroll">
          <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[600px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono-num text-[11px] uppercase">
                <th className="py-2 pr-4">{isDe ? "Empfänger / Anbieter" : "Recipient / Provider"}</th>
                <th className="py-2 pr-4">{isDe ? "Zweck" : "Purpose"}</th>
                <th className="py-2">{isDe ? "Transfergarantien" : "Transfer Safeguards"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {processors.map((p) => (
                <tr key={p.name}>
                  <td className="py-3 pr-4 font-semibold text-[var(--text-primary)] align-top">{p.name}</td>
                  <td className="py-3 pr-4 text-[var(--text-secondary)] align-top">{p.purpose}</td>
                  <td className="py-3 text-[var(--text-secondary)] align-top font-mono-num text-xs">{p.transfer}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Trash2 className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe ? "5. Genaue Speicherdauern" : "5. Retention Periods"}
          </h2>
        </div>
        <div className="overflow-x-auto matrix-scroll">
          <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[580px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono-num text-[11px] uppercase">
                <th className="py-2 pr-4">{isDe ? "Datenkategorie" : "Data Category"}</th>
                <th className="py-2 pr-4">{isDe ? "Speicherdauer" : "Retention Period"}</th>
                <th className="py-2">{isDe ? "Rechtsgrundlage" : "Legal Basis"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {retentionRows.map((r) => (
                <tr key={r.item}>
                  <td className="py-3 pr-4 font-medium text-[var(--text-primary)] align-top">{r.item}</td>
                  <td className="py-3 pr-4 text-[var(--accent-volt-text)] font-mono-num text-xs align-top">{r.period}</td>
                  <td className="py-3 text-[var(--text-secondary)] font-mono-num text-xs align-top">{r.basis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
          {isDe
            ? "6. Wall of Shame, Bestenliste & Creator-Referral-Programm"
            : "6. Wall of Shame, Leaderboard & Creator Referral Anti-Fraud"}
        </h2>
        <ul className="list-disc pl-5 flex flex-col gap-2 text-[var(--text-secondary)]">
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Öffentliche Bestenliste:" : "Public Leaderboard:"}
            </strong>{" "}
            {isDe
              ? "Nur bei ausdrücklichem Einzel-Opt-in; Team-Zeilen erscheinen erst bei einstimmiger Zustimmung aller Pact-Mitglieder."
              : "Strict individual opt-in only; team entries appear exclusively with unanimous consent from every pact member."}
          </li>
          <li>
            <strong className="text-[var(--text-primary)]">Wall of Shame:</strong>{" "}
            {isDe
              ? "Strikt freiwilliges Opt-in. Öffentliche Fotos bleiben deaktiviert, sofern das Regulatory-Flag nicht aktiv ist (derzeit: " +
                (config.enablePublicShamePhotos ? "aktiv" : "deaktiviert — nur Kennzahlen") +
                "). Bei jeder Meldung greift sofortiges Auto-Hide bis zur Prüfung."
              : "Strict opt-in only. Public photos remain disabled unless the regulatory flag is active (currently: " +
                (config.enablePublicShamePhotos ? "enabled" : "disabled — stats only") +
                "). Abuse reports trigger immediate auto-hide pending moderation review."}
          </li>
          <li>
            <strong className="text-[var(--text-primary)]">
              {isDe ? "Referral-Betrugsprävention:" : "Referral Anti-Fraud:"}
            </strong>{" "}
            {isDe
              ? "Zur Verhinderung von Selbstempfehlungen und Chargeback-Missbrauch verarbeiten wir Referral-Codes, eine 30-Tage-Sperrfrist sowie Stripe-Karten-Fingerprints (Hashes) auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO."
              : "To prevent self-referrals and chargeback abuse, we process referral codes, 30-day hold status, and hashed Stripe card fingerprints under Art. 6(1)(f) GDPR."}
          </li>
        </ul>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <UserCheck className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "7. Deine Rechte (Art. 15–21 & Art. 77 DSGVO) & Cookies"
              : "7. Your Rights (Art. 15–21 & Art. 77 GDPR) & Cookies"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Du hast jederzeit das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), kostenlose sofortige Löschung (Art. 17), Einschränkung (Art. 18), Datenübertragbarkeit als JSON-Export (Art. 20 — direkt in den Einstellungen), Widerspruch gegen Verarbeitungen auf Basis von Art. 6 Abs. 1 lit. f (Art. 21) sowie Widerruf erteilter Einwilligungen (Art. 7 Abs. 3 DSGVO)."
            : "You have the right to access (Art. 15), rectification (Art. 16), free immediate erasure (Art. 17), restriction (Art. 18), machine-readable JSON portability (Art. 20 — directly in Settings), objection to Art. 6(1)(f) processing (Art. 21), and withdrawal of consent at any time (Art. 7(3) GDPR)."}
        </p>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Beschwerderecht (Art. 77 DSGVO): Du hast das Recht, dich bei jeder Datenschutz-Aufsichtsbehörde zu beschweren (z. B. dem Bundesbeauftragten für den Datenschutz und die Informationsfreiheit oder der Landesdatenschutzbehörde deines Wohn- bzw. Arbeitsorts oder des Unternehmenssitzes)."
            : "Right to complain (Art. 77 GDPR): You may lodge a complaint with any EU data protection supervisory authority, in particular in Germany (BfDI or the state authority at your residence, workplace, or the operator's seat)."}
        </p>
        <p className="text-xs text-[var(--text-secondary)]">
          {isDe
            ? "Cookies (§ 25 Abs. 2 Nr. 2 TDDDG): Wir setzen ausschließlich technisch notwendige Cookies (lockdin_session für den Login und lockdin_locale für die Sprachwahl). Keine Werbe- oder Cross-Site-Tracking-Cookies."
            : "Cookies (§ 25(2) Nr. 2 TDDDG): We use strictly necessary cookies only (lockdin_session for authentication and lockdin_locale for language choice). Zero advertising or cross-site tracking cookies."}
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link href="/settings" className="text-xs font-semibold text-[var(--accent-volt-text)] hover:underline">
            {isDe ? "Zu Export & Art.-17-Löschung in Einstellungen →" : "Open Export & Art. 17 Erasure in Settings →"}
          </Link>
          <Link href="/impressum" className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            {t.footer.impressum} →
          </Link>
        </div>
      </section>
    </LegalPageFrame>
  );
}
