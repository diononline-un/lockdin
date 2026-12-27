import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Mail, ShieldAlert, Scale } from "lucide-react";
import { formatLegalValue, getConfig } from "@/lib/config";
import { getServerI18n } from "@/lib/i18n/server";
import { LegalPageFrame } from "@/components/LegalPageFrame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Impressum",
  description: "Statutory legal notice pursuant to § 5 DDG and DSA Art. 11/12 contact.",
};

export default async function ImpressumPage() {
  const { locale, t } = await getServerI18n();
  const config = getConfig();
  const { legal } = config;
  const isDe = locale === "de";

  const rows = [
    { label: t.legal.companyLabel, value: formatLegalValue(legal.companyName) },
    { label: t.legal.representativeLabel, value: formatLegalValue(legal.representative) },
    { label: t.legal.addressLabel, value: formatLegalValue(legal.address) },
    { label: t.legal.emailLabel, value: formatLegalValue(legal.email) },
    { label: t.legal.phoneLabel, value: formatLegalValue(legal.phone) },
    { label: t.legal.registryLabel, value: formatLegalValue(legal.registry) },
    { label: t.legal.vatIdLabel, value: formatLegalValue(legal.vatId) },
  ];

  const dsaContact = formatLegalValue(legal.dsaEmail ?? legal.email);

  return (
    <LegalPageFrame
      locale={locale}
      badge="§ 5 DDG · Art. 11 & 12 DSA"
      title={t.legal.impressumTitle}
      subtitle={
        isDe
          ? "Gesetzliche Anbieterkennzeichnung gemäß § 5 Digitale-Dienste-Gesetz (DDG) sowie zentrale Kontaktstelle nach dem Digital Services Act (DSA)."
          : "Statutory provider disclosure pursuant to § 5 German Digital Services Act (DDG) and Single Point of Contact under the EU Digital Services Act (DSA)."
      }
    >
      <section className="surface-panel p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Building2 className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe ? "Angaben gemäß § 5 DDG" : "Provider Information (§ 5 DDG)"}
          </h2>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {rows.map((row) => (
            <div key={row.label} className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase tracking-wider text-[var(--text-secondary)]">
                {row.label}
              </dt>
              <dd className="text-sm font-medium text-[var(--text-primary)] break-words whitespace-pre-line">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>

        <p className="text-xs text-[var(--text-secondary)]">
          {isDe
            ? "Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV (soweit anwendbar): die oben genannte vertretungsberechtigte Person unter der angegebenen Anschrift."
            : "Responsible for editorial content pursuant to § 18 Abs. 2 MStV (where applicable): the authorized representative listed above at the stated postal address."}
        </p>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Mail className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.legal.dsaContactLabel}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Zentrale Kontaktstelle für Behörden der Mitgliedstaaten, die Europäische Kommission, das Europäische Gremium für digitale Dienste sowie Nutzerinnen und Nutzer (Art. 11 und Art. 12 der Verordnung (EU) 2022/2065 – DSA):"
            : "Single Point of Contact for Member State authorities, the European Commission, the European Board for Digital Services, and recipients of the service (Art. 11 & Art. 12 Regulation (EU) 2022/2065 – DSA):"}
        </p>
        <div className="surface-elevated p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <span className="font-mono-num text-sm text-[var(--text-primary)] break-all">{dsaContact}</span>
          <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] self-start sm:self-auto">
            {isDe ? "Sprachen: Deutsch, Englisch" : "Languages: German, English"}
          </span>
        </div>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-orange)]">
          <ShieldAlert className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "Meldung rechtswidriger Inhalte (Notice & Action)"
              : "Notice & Action Reporting"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Freiwillige Einträge auf der Wall of Shame können direkt über den Button „Melden“ gemeldet werden und werden bis zur Prüfung sofort automatisch ausgeblendet. Alternativ kannst du Meldungen nach Art. 16 DSA jederzeit an die oben genannte DSA-Kontaktstelle richten."
            : "Opt-in Wall of Shame entries can be reported directly using the in-app 'Report' button and are automatically hidden pending moderation review. You may also submit Art. 16 DSA notices at any time to the Single Point of Contact above."}
        </p>
        <div>
          <Link href="/wall-of-shame" className="text-xs font-semibold text-[var(--accent-volt-text)] hover:underline">
            {isDe ? "Zur Wall of Shame →" : "Go to Wall of Shame →"}
          </Link>
        </div>
      </section>

      <section className="surface-panel p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Scale className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "Verbraucherstreitbeilegung (§ 36 VSBG)"
              : "Consumer Dispute Resolution (§ 36 VSBG)"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "Wir sind weder verpflichtet noch bereit, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen. Bei Anfragen wende dich bitte direkt an unsere oben genannte E-Mail-Adresse."
            : "We are neither obligated nor willing to participate in dispute resolution proceedings before a consumer arbitration board. For support or complaints, please contact us directly using the email address above."}
        </p>
        <p className="text-xs text-[var(--text-secondary)]">
          {isDe
            ? "Hinweis: Die frühere EU-Plattform zur Online-Streitbeilegung (OS-Plattform) wurde gemäß Verordnung (EU) 2024/3228 eingestellt."
            : "Note: The former EU Online Dispute Resolution (ODR) platform was discontinued pursuant to Regulation (EU) 2024/3228."}
        </p>
      </section>
    </LegalPageFrame>
  );
}
