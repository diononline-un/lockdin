import React from "react";
import type { Metadata } from "next";
import { FileCheck2, Info, Mail } from "lucide-react";
import { formatLegalValue, getConfig } from "@/lib/config";
import { getServerI18n } from "@/lib/i18n/server";
import { LegalPageFrame } from "@/components/LegalPageFrame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Widerrufsbelehrung · Right of Withdrawal",
  description:
    "German statutory Muster-Widerrufsbelehrung for digital services pursuant to § 356 Abs. 4 BGB plus Muster-Widerrufsformular.",
};

export default async function WiderrufPage() {
  const { locale, t } = await getServerI18n();
  const config = getConfig();
  const { legal } = config;
  const isDe = locale === "de";

  const companyName = formatLegalValue(legal.companyName);
  const address = formatLegalValue(legal.address);
  const email = formatLegalValue(legal.email);
  const phone = formatLegalValue(legal.phone);

  const morNote =
    config.morProvider === "paddle"
      ? isDe
        ? "Bei Käufen über unseren Merchant of Record Paddle.com Market Ltd. kannst du deinen Widerruf wahlweise direkt an Paddle (laut Bestellbeleg) oder an uns richten; bei uns eingehende Erklärungen leiten wir unverzüglich weiter."
        : "For purchases processed by our Merchant of Record Paddle.com Market Ltd., you may send your withdrawal notice either directly to Paddle (per your receipt) or to us; we promptly forward notices received by us."
      : config.morProvider === "stripe_managed"
        ? isDe
          ? "Bei Käufen über Stripe Managed Payments kannst du deinen Widerruf direkt an den auf dem Beleg genannten Vertragspartner oder an uns richten."
          : "For purchases processed via Stripe Managed Payments, you may send your withdrawal notice directly to the seller named on your receipt or to us."
        : isDe
          ? "Hinweis (Self-Hosted / Testmodus): Sofern ein Produktiv-Merchant-of-Record aktiviert wird, kann der Widerruf auch direkt gegenüber dem auf dem Beleg genannten Verkäufer erklärt werden."
          : "Note (Self-Hosted / Test mode): When a live Merchant of Record is enabled, withdrawal may also be submitted directly to the seller shown on your receipt.";

  return (
    <LegalPageFrame
      locale={locale}
      badge="§ 356 Abs. 4 BGB · Dienstleistungen"
      title={t.legal.widerrufTitle}
      subtitle={
        isDe
          ? "Gesetzliche Widerrufsbelehrung für Verträge über digitale Dienstleistungen (nicht § 356 Abs. 5 BGB für digitale Inhalte) sowie das gesetzliche Muster-Widerrufsformular."
          : "Statutory withdrawal instructions for digital SERVICES under § 356 Abs. 4 BGB (NOT § 356 Abs. 5 BGB for digital content downloads), plus the statutory model withdrawal form."
      }
    >
      <section className="surface-panel p-6 flex flex-col gap-3 border-[var(--accent-volt-border)]">
        <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
          <Info className="w-4 h-4" />
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {isDe
              ? "Rechtliche Einordnung: § 356 Abs. 4 BGB (Dienstleistungen)"
              : "Legal Classification: § 356 Abs. 4 BGB (Digital Services)"}
          </h2>
        </div>
        <p className="text-[var(--text-secondary)]">
          {isDe
            ? "LOCKDIN Season Passes, Commitment Cashback Passes (IRON / TITANIUM / OBSIDIAN) und optionale Locked-In-Mode-Verträge sind fortlaufende digitale Dienstleistungen (§ 312f / § 356 Abs. 4 BGB) — keine einmaligen digitalen Download-Inhalte im Sinne von § 356 Abs. 5 BGB. Ein vorzeitiges Erlöschen des Widerrufsrechts tritt daher erst bei vollständiger Vertragserfüllung ein, nachdem du ausdrücklich zugestimmt und den Verlust zur Kenntnis genommen hast."
            : "LOCKDIN Season Passes, Commitment Cashback Passes (IRON / TITANIUM / OBSIDIAN), and optional Locked-In-Mode agreements constitute ongoing digital SERVICES (§ 356 Abs. 4 BGB) — NOT standalone digital content downloads under § 356 Abs. 5 BGB. Premature expiry of the right of withdrawal therefore occurs ONLY upon complete performance of the service after your express consent and acknowledgement."}
        </p>
        <p className="text-xs text-[var(--text-secondary)]">{morNote}</p>
      </section>

      {/* Binding German statutory wording (always shown) */}
      <section className="surface-panel p-6 sm:p-7 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
            <FileCheck2 className="w-4 h-4" />
            <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
              Widerrufsbelehrung (Amtliches Muster — Dienstleistungen)
            </h2>
          </div>
          <span className="font-mono-num text-[10px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            DE · MAẞGEBLICHE FASSUNG
          </span>
        </div>

        <div className="flex flex-col gap-4 text-sm text-[var(--text-primary)] leading-relaxed">
          <div>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)] mb-1">Widerrufsrecht</h3>
            <p>
              Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu
              widerrufen. Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.
            </p>
            <p className="mt-2">
              Um Ihr Widerrufsrecht auszuzuüben, müssen Sie uns (
              <strong className="text-[var(--text-primary)]">{companyName}</strong>, {address}, E-Mail:{" "}
              <span className="font-mono-num">{email}</span>
              {legal.phone ? `, Telefon: ${phone}` : ""}) mittels einer eindeutigen Erklärung (z. B. ein
              mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu
              widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular
              verwenden, das jedoch nicht vorgeschrieben ist.
            </p>
            <p className="mt-2">
              Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung
              des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.
            </p>
          </div>

          <div>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)] mb-1">
              Folgen des Widerrufs
            </h3>
            <p>
              Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen
              erhalten haben, unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag
              zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns
              eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe
              Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn,
              mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen
              dieser Rückzahlung Entgelte berechnet.
            </p>
            <p className="mt-2">
              Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen sollen,
              so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem
              Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses
              Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang
              der im Vertrag vorgesehenen Dienstleistungen entspricht (§ 357a Abs. 2 BGB).
            </p>
          </div>

          <div className="surface-elevated p-4 border-l-2 border-[var(--accent-volt-text)]">
            <h3 className="font-display text-sm font-bold text-[var(--accent-volt-text)] mb-1">
              Hinweis zum vorzeitigen Erlöschen des Widerrufsrechts (§ 356 Abs. 4 BGB)
            </h3>
            <p className="text-xs sm:text-sm text-[var(--text-primary)]">
              Das Widerrufsrecht erlischt bei einem Vertrag zur Erbringung von Dienstleistungen erst
              dann vorzeitig, wenn wir die Dienstleistung{" "}
              <strong>vollständig erbracht</strong> haben und — bei einem Vertrag, der Sie zur
              Zahlung eines Preises verpflichtet — Sie vor Beginn der Ausführung ausdrücklich zugestimmt
              haben, dass wir mit der Ausführung der Dienstleistung vor Ablauf der Widerrufsfrist
              beginnen, und zugleich Ihre Kenntnis davon bestätigt haben, dass Sie Ihr Widerrufsrecht
              mit vollständiger Vertragserfüllung verlieren (§ 356 Abs. 4 Nr. 2 BGB).
            </p>
          </div>
        </div>
      </section>

      {!isDe && (
        <section className="surface-panel p-6 sm:p-7 flex flex-col gap-4">
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            English Translation (For Convenience — German Statutory Text Above Governs)
          </h2>
          <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)] leading-relaxed">
            <p>
              <strong className="text-[var(--text-primary)]">Right of Withdrawal:</strong> You have the right to
              withdraw from this contract within 14 days without giving any reason. The withdrawal
              period expires 14 days from the day of the conclusion of the contract. To exercise your
              right, inform us (<span className="text-[var(--text-primary)]">{companyName}</span>, {address},
              email: <span className="font-mono-num text-[var(--text-primary)]">{email}</span>) by a clear
              statement (e.g., letter or email). You may use the model form below, though it is not
              mandatory.
            </p>
            <p>
              <strong className="text-[var(--text-primary)]">Effects of Withdrawal:</strong> We will reimburse all
              payments received from you without undue delay and no later than 14 days after receipt
              of your notice, using the same means of payment unless otherwise agreed, with no fees.
              If you requested performance of the services to begin during the withdrawal period, you
              shall pay a proportionate amount for the services already performed up to the time you
              notified us (§ 357a Abs. 2 BGB).
            </p>
            <p>
              <strong className="text-[var(--text-primary)]">Premature Expiry (§ 356 Abs. 4 BGB):</strong> For
              digital service contracts, your right of withdrawal expires prematurely only when the
              service has been <strong>completely performed</strong> and, for paid contracts, you gave
              express prior consent to begin performance during the withdrawal period and acknowledged
              losing your right of withdrawal upon complete performance.
            </p>
          </div>
        </section>
      )}

      {/* Statutory Model Withdrawal Form */}
      <section className="surface-panel p-6 sm:p-7 flex flex-col gap-4 border-[var(--border-strong)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[var(--accent-volt-text)]">
            <Mail className="w-4 h-4" />
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
              Muster-Widerrufsformular (Anlage 2 zu Art. 246a § 1 Abs. 2 S. 1 Nr. 1 EGBGB)
            </h2>
          </div>
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          {isDe
            ? "(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)"
            : "(Complete and return this form only if you wish to withdraw from the contract.)"}
        </p>

        <div className="surface-elevated p-5 font-mono-num text-xs sm:text-sm text-[var(--text-primary)] leading-loose border border-[var(--border-subtle)]">
          <p>
            An: {companyName}
            <br />
            Anschrift: {address}
            <br />
            E-Mail: {email}
          </p>
          <p className="mt-4">
            Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über die
            Erbringung der folgenden Dienstleistung (*):
          </p>
          <p className="mt-3 text-[var(--text-secondary)]">__________________________________________________</p>
          <p className="mt-3">Bestellt am (*) / erhalten am (*): ___________________________</p>
          <p className="mt-2">Name des/der Verbraucher(s): _______________________________</p>
          <p className="mt-2">Anschrift des/der Verbraucher(s): __________________________</p>
          <p className="mt-2">
            Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier):
            _________________________
          </p>
          <p className="mt-2">Datum: _____________________________________________________</p>
          <p className="mt-4 text-[11px] text-[var(--text-secondary)]">(*) Unzutreffendes streichen.</p>
        </div>
      </section>
    </LegalPageFrame>
  );
}
