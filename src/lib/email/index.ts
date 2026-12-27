import nodemailer from "nodemailer";
import { db } from "../../db";
import {
  emailLogs,
  type CommitmentPayoutCadence,
  type CommitmentTier,
  type EmailTemplate,
  type LocaleCode,
  type StakeMode,
} from "../../db/schema";
import { formatLegalValue, getConfig, isDevEnvironment } from "../config";
import { sha256Hex } from "../crypto";
import { formatMoney } from "../format";

export interface SendEmailInput {
  userId?: string | null;
  toEmail: string;
  template: EmailTemplate;
  subject: string;
  textBody: string;
  htmlBody?: string;
}

export interface SendEmailResult {
  id: string;
  provider: string;
  status: "sent" | "logged_mock" | "failed";
  bodyHash: string;
  error?: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function textToSimpleHtml(text: string): string {
  const escaped = escapeHtml(text).replaceAll("\n", "<br/>");
  return `<div style="font-family:Inter,Arial,sans-serif;line-height:1.5;color:#111;max-width:640px;">${escaped}</div>`;
}

/**
 * Transactional email dispatcher supporting `mock`, `smtp` (`nodemailer`), and `resend`.
 * Always hashes the plain-text body with SHA-256 and logs to `email_logs` as durable-medium
 * delivery proof (§ 312f Abs. 2 BGB).
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const cfg = getConfig();
  const bodyHash = sha256Hex(input.textBody);
  const toEmail = input.toEmail.trim().toLowerCase();
  const htmlBody = input.htmlBody ?? textToSimpleHtml(input.textBody);

  let status: "sent" | "logged_mock" | "failed" = "failed";
  let errorMessage: string | undefined;

  try {
    if (cfg.emailProvider === "mock") {
      if (isDevEnvironment()) {
        // Avoid logging password reset OTP codes outside dev environments.
        console.info(
          `[LOCKDIN][EMAIL:mock] to=${toEmail} template=${input.template} subject="${input.subject}" hash=${bodyHash.slice(0, 12)}`
        );
      }
      status = "logged_mock";
    } else if (cfg.emailProvider === "smtp") {
      if (!cfg.smtp.host) {
        throw new Error("SMTP_HOST is not configured.");
      }
      const transporter = nodemailer.createTransport({
        host: cfg.smtp.host,
        port: cfg.smtp.port,
        secure: cfg.smtp.secure,
        auth:
          cfg.smtp.user && cfg.smtp.pass
            ? { user: cfg.smtp.user, pass: cfg.smtp.pass }
            : undefined,
      });
      await transporter.sendMail({
        from: cfg.emailFrom,
        to: toEmail,
        subject: input.subject,
        text: input.textBody,
        html: htmlBody,
      });
      status = "sent";
    } else if (cfg.emailProvider === "resend") {
      if (!cfg.resendApiKey) {
        throw new Error("RESEND_API_KEY is not configured.");
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: cfg.emailFrom,
          to: [toEmail],
          subject: input.subject,
          text: input.textBody,
          html: htmlBody,
        }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`Resend API error ${res.status}: ${detail.slice(0, 200)}`);
      }
      status = "sent";
    }
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof Error ? err.message : "Email dispatch failed.";
    console.error(`[LOCKDIN][EMAIL:${cfg.emailProvider}] failed template=${input.template}: ${errorMessage}`);
  }

  const [logged] = await db
    .insert(emailLogs)
    .values({
      userId: input.userId ?? null,
      toEmail,
      template: input.template,
      subject: input.subject,
      provider: cfg.emailProvider,
      status,
      bodyHash,
    })
    .returning({ id: emailLogs.id });

  return {
    id: logged.id,
    provider: cfg.emailProvider,
    status,
    bodyHash,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

function getWithdrawalNotice(locale: LocaleCode, cfg: ReturnType<typeof getConfig>): string {
  const baseUrl = cfg.appUrl.replace(/\/+$/, "");
  const companyName = formatLegalValue(cfg.legal.companyName);
  const address = formatLegalValue(cfg.legal.address);
  const email = formatLegalValue(cfg.legal.email);
  const phonePart = cfg.legal.phone ? `, Telefon: ${cfg.legal.phone}` : "";

  const musterDe = [
    "---",
    "Widerrufsbelehrung (Dienstleistungen, § 356 Abs. 4 BGB)",
    "",
    "Widerrufsrecht",
    "Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen. Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.",
    `Um Ihr Widerrufsrecht auszuüben, müssen Sie uns (${companyName}, ${address}, E-Mail: ${email}${phonePart}) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist.`,
    "Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.",
    "",
    "Folgen des Widerrufs",
    "Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.",
    "Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen sollen, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht (§ 357a Abs. 2 BGB).",
    "",
    "Hinweis zum vorzeitigen Erlöschen (§ 356 Abs. 4 BGB):",
    "Das Widerrufsrecht erlischt bei einem Vertrag zur Erbringung von Dienstleistungen vorzeitig erst dann, wenn wir die Dienstleistung vollständig erbracht haben und Sie vor Beginn der Ausführung ausdrücklich zugestimmt haben, dass wir mit der Ausführung vor Ablauf der Widerrufsfrist beginnen, sowie Ihre Kenntnis vom Verlust des Widerrufsrechts bei vollständiger Vertragserfüllung bestätigt haben.",
    "",
    "Muster-Widerrufsformular (Anlage 2 zu Art. 246a § 1 Abs. 2 S. 1 Nr. 1 EGBGB)",
    "(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)",
    `An: ${companyName}, ${address}, E-Mail: ${email}`,
    "Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über die Erbringung der folgenden Dienstleistung (*):",
    "Bestellt am (*) / erhalten am (*):",
    "Name des/der Verbraucher(s):",
    "Anschrift des/der Verbraucher(s):",
    "Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier):",
    "Datum:",
    "(*) Unzutreffendes streichen.",
    "",
    `AGB: ${baseUrl}/agb`,
    `Widerrufsbelehrung: ${baseUrl}/widerruf`,
    `Verträge kündigen (§ 312k BGB): ${baseUrl}/cancel`,
  ].join("\n");

  if (locale === "de") {
    return musterDe;
  }

  return [
    "---",
    "Statutory Right of Withdrawal (§ 356 Abs. 4 BGB — Digital Services)",
    "Consumers have a 14-day right of withdrawal from contract conclusion. For digital services, the right expires prematurely only after complete performance with your express prior consent and acknowledgement of loss. Note: the binding German statutory Muster-Widerrufsbelehrung and model form follow below.",
    `Terms (AGB): ${baseUrl}/agb`,
    `Withdrawal Policy: ${baseUrl}/widerruf`,
    `Cancel Contracts (§ 312k BGB): ${baseUrl}/cancel`,
    "",
    musterDe,
  ].join("\n");
}

export async function sendContractConfirmationEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  pactTitle: string;
  stakeMode: StakeMode;
  penaltyCents: number;
  monthlyCapCents: number;
  currency: string;
  platformFeePct: number;
  rulesHash: string;
  durationWeeks: number;
  workoutsPerWeek: number;
  startDate: string;
}): Promise<SendEmailResult> {
  const cfg = getConfig();
  const isDe = params.locale === "de";
  const penaltyText = formatMoney(params.penaltyCents, params.currency, params.locale);
  const capText = formatMoney(params.monthlyCapCents, params.currency, params.locale);
  const modeLabel =
    params.stakeMode === "locked_in_mode" ? "Locked-In Mode (LIM)" : "EZ-Mode (P2P Tracking)";

  const subject = isDe
    ? `Vertragsbestätigung: ${params.pactTitle} — LOCKDIN`
    : `Contract Confirmation: ${params.pactTitle} — LOCKDIN`;

  const feeLine =
    params.stakeMode === "locked_in_mode"
      ? isDe
        ? `Servicegebühr (LIM): ${params.platformFeePct}% inkl. gesetzl. USt. zzgl. auf abgerechnete Fehltermine`
        : `Service Fee (LIM): ${params.platformFeePct}% incl. statutory VAT added on billed penalty principal`
      : isDe
        ? "Servicegebühr: 0% (keine Plattform-Abwicklung von Strafen im EZ-Mode)"
        : "Service Fee: 0% (no platform-collected penalties in EZ-Mode)";

  const textBody = isDe
    ? [
        `Dies ist Ihre Vertragsbestätigung auf einem dauerhaften Datenträger (§ 312f Abs. 2 BGB).`,
        "",
        `Pact: ${params.pactTitle}`,
        `Modus: ${modeLabel}`,
        `Startdatum: ${params.startDate}`,
        `Dauer: ${params.durationWeeks} Wochen`,
        `Wochenziel: ${params.workoutsPerWeek}x / Woche`,
        `Strafe pro verpasstem Workout: ${penaltyText}`,
        `Monatliche Obergrenze (Cap): ${capText}`,
        feeLine,
        `Unveränderlicher Rules-Hash (SHA-256): ${params.rulesHash}`,
        "",
        getWithdrawalNotice("de", cfg),
      ].join("\n")
    : [
        `This is your contract confirmation on a durable medium (§ 312f Abs. 2 BGB).`,
        "",
        `Pact: ${params.pactTitle}`,
        `Mode: ${modeLabel}`,
        `Start date: ${params.startDate}`,
        `Duration: ${params.durationWeeks} weeks`,
        `Target: ${params.workoutsPerWeek}x / week`,
        `Missed workout penalty: ${penaltyText}`,
        `Monthly penalty cap: ${capText}`,
        feeLine,
        `Immutable rulesHash (SHA-256): ${params.rulesHash}`,
        "",
        getWithdrawalNotice("en", cfg),
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "contract_confirmation",
    subject,
    textBody,
  });
}

export async function sendSeasonPassConfirmationEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  tier: "solo" | "group";
  grossAmountCents: number;
  currency: string;
  morProvider: string;
  expiresAt: Date;
  hostedReceiptUrl?: string | null;
}): Promise<SendEmailResult> {
  const cfg = getConfig();
  const isDe = params.locale === "de";
  const grossText = formatMoney(params.grossAmountCents, params.currency, params.locale);
  const tierLabel = params.tier === "group" ? "Group Season Pass (up to 8 guests)" : "Solo Season Pass";
  const expiryText = params.expiresAt.toISOString().slice(0, 10);

  const subject = isDe
    ? `Bestellbestätigung: ${tierLabel} — LOCKDIN`
    : `Order Confirmation: ${tierLabel} — LOCKDIN`;

  const receiptLine = params.hostedReceiptUrl
    ? isDe
      ? `Rechnung/Beleg (Merchant of Record): ${params.hostedReceiptUrl}`
      : `Invoice/Receipt (Merchant of Record): ${params.hostedReceiptUrl}`
    : isDe
      ? `Merchant of Record: ${params.morProvider}`
      : `Merchant of Record: ${params.morProvider}`;

  const textBody = isDe
    ? [
        "Vielen Dank für Ihre Bestellung. Dies ist Ihre Bestätigung auf einem dauerhaften Datenträger (§ 312f Abs. 2 BGB).",
        "",
        `Produkt: ${tierLabel}`,
        `Gesamtpreis (brutto inkl. gesetzl. USt.): ${grossText}`,
        `Laufzeit gültig bis: ${expiryText}`,
        `Zahlungsabwicklung / Merchant of Record: ${params.morProvider}`,
        receiptLine,
        "",
        getWithdrawalNotice("de", cfg),
      ].join("\n")
    : [
        "Thank you for your order. This is your confirmation on a durable medium (§ 312f Abs. 2 BGB).",
        "",
        `Product: ${tierLabel}`,
        `Total price (gross incl. statutory VAT): ${grossText}`,
        `Valid through: ${expiryText}`,
        `Payment processor / Merchant of Record: ${params.morProvider}`,
        receiptLine,
        "",
        getWithdrawalNotice("en", cfg),
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "season_pass_confirmation",
    subject,
    textBody,
  });
}

export async function sendCommitmentPassConfirmationEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  tier: CommitmentTier;
  grossAmountCents: number;
  serviceFeeCents: number;
  maxCashbackCents: number;
  currency: string;
  rulesHash: string;
  startsAt: Date;
  endsAt: Date;
  minWorkoutsPerWeek?: number;
  blocksTotal?: number;
  payoutCadence?: CommitmentPayoutCadence;
  morProvider?: string;
  hostedReceiptUrl?: string | null;
}): Promise<SendEmailResult> {
  const cfg = getConfig();
  const isDe = params.locale === "de";
  const tierLabel = params.tier.toUpperCase();
  const grossText = formatMoney(params.grossAmountCents, params.currency, params.locale);
  const feeText = formatMoney(params.serviceFeeCents, params.currency, params.locale);
  const maxCashbackText = formatMoney(params.maxCashbackCents, params.currency, params.locale);
  const minWorkouts = params.minWorkoutsPerWeek ?? 3;
  const blocksTotal = params.blocksTotal ?? 13;
  const payoutCadence = params.payoutCadence ?? "year_end";
  const morProvider = params.morProvider ?? "paddle";
  const operatorName = formatLegalValue(cfg.legal.companyName);
  const startText = params.startsAt.toISOString().slice(0, 10);
  const endText = params.endsAt.toISOString().slice(0, 10);

  const cadenceText =
    payoutCadence === "monthly_blocks"
      ? isDe
        ? "Monatsblöcke (alle 4 Wochen nach Block-Abschluss)"
        : "Monthly blocks (every 4 weeks after block evaluation)"
      : isDe
        ? "Jahresende (nach 52 Wochen / 13 Blöcken)"
        : "Year-end (after 52 weeks / 13 blocks)";

  const contractingPartnerText =
    morProvider === "paddle"
      ? "Paddle.com Market Ltd. (Merchant of Record)"
      : morProvider === "stripe_managed"
        ? `${operatorName} (Stripe Managed Payments)`
        : `${operatorName} (${morProvider})`;

  const subject = isDe
    ? `Vertragsbestätigung: Commitment Cashback Pass ${tierLabel} — LOCKDIN`
    : `Contract Confirmation: Commitment Cashback Pass ${tierLabel} — LOCKDIN`;

  const receiptLine = params.hostedReceiptUrl
    ? isDe
      ? `Rechnung/Beleg: ${params.hostedReceiptUrl}`
      : `Invoice/Receipt: ${params.hostedReceiptUrl}`
    : isDe
      ? "Belegabruf jederzeit im Konto unter /settings."
      : "Receipt available anytime in your account under /settings.";

  const textBody = isDe
    ? [
        "Vielen Dank für Ihren Abschluss. Dies ist Ihre Vertragsbestätigung auf einem dauerhaften Datenträger (§ 312f Abs. 2 BGB).",
        "",
        `Produkt: Commitment Cashback Pass — ${tierLabel}`,
        `Vertragspartner / Zahlungsabwicklung: ${contractingPartnerText}`,
        `Gesamtpreis (brutto inkl. gesetzl. USt.): ${grossText}`,
        `Feste Servicegebühr (nicht erstattungsfähig, inkl. gesetzl. USt.): ${feeText}`,
        `Maximal auszahlbarer Cashback-Anteil: ${maxCashbackText}`,
        `Gewählter Cashback-Auszahlungsrhythmus: ${cadenceText}`,
        `Laufzeit: ${startText} bis ${endText} (52 Wochen / ${blocksTotal} × 4-Wochen-Blöcke)`,
        `Verbindliche Nachweisregeln: ${minWorkouts}x pro Woche verifizierte Echt-Nachweise (Foto, Hevy, Strava oder iOS Shortcut mit Foto; keine manuellen Einträge, mind. 25 Min., max. 1 Workout/Tag, 0 Freezes, 0 Make-ups, 0 Krankheitstage, 0 Half-Credits).`,
        `Unveränderlicher Rules-Hash (SHA-256): ${params.rulesHash}`,
        receiptLine,
        "",
        getWithdrawalNotice("de", cfg),
      ].join("\n")
    : [
        "Thank you for your purchase. This is your contract confirmation on a durable medium (§ 312f Abs. 2 BGB).",
        "",
        `Product: Commitment Cashback Pass — ${tierLabel}`,
        `Contracting partner / Merchant: ${contractingPartnerText}`,
        `Total price (gross incl. statutory VAT): ${grossText}`,
        `Fixed service fee (non-refundable, incl. statutory VAT): ${feeText}`,
        `Maximum refundable cashback principal: ${maxCashbackText}`,
        `Selected cashback payout cadence: ${cadenceText}`,
        `Term: ${startText} to ${endText} (52 weeks / ${blocksTotal} × 4-week blocks)`,
        `Binding real-proof rules: ${minWorkouts}x/week verified real proofs (photo, Hevy, Strava, or iOS Shortcut with photo; NO manual entries, min 25 min, max 1 workout/day, 0 freezes, 0 make-ups, 0 sick credits, 0 half-credits).`,
        `Immutable rulesHash (SHA-256): ${params.rulesHash}`,
        receiptLine,
        "",
        getWithdrawalNotice("en", cfg),
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "commitment_pass_confirmation",
    subject,
    textBody,
  });
}

export async function sendGraceWarningEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  pactTitle: string;
  billingMonth: string;
  totalChargeCents: number;
  currency: string;
  graceDeadlineAt: Date;
}): Promise<SendEmailResult> {
  const cfg = getConfig();
  const appUrl = cfg.appUrl.replace(/\/+$/, "");
  const isDe = params.locale === "de";
  const amountText = formatMoney(params.totalChargeCents, params.currency, params.locale);
  const deadlineText = params.graceDeadlineAt.toISOString().slice(0, 16).replace("T", " ") + " UTC";

  const subject = isDe
    ? `Zahlungserinnerung (Nachfrist): ${params.pactTitle} — LOCKDIN`
    : `Payment Reminder (Grace Period): ${params.pactTitle} — LOCKDIN`;

  const textBody = isDe
    ? [
        `Ihre Monatsabrechnung (${params.billingMonth}) für "${params.pactTitle}" konnte nicht eingezogen werden.`,
        `Offener Betrag: ${amountText}`,
        `Bitte aktualisieren Sie Ihre Karte bis zum ${deadlineText} (${appUrl}/settings).`,
        "Nach Ablauf der Nachfrist wird die Mitgliedschaft auf 'defaulted' gesetzt; es fallen dann keine weiteren wöchentlichen Strafen mehr an.",
      ].join("\n")
    : [
        `Your monthly billing charge (${params.billingMonth}) for "${params.pactTitle}" could not be collected.`,
        `Amount due: ${amountText}`,
        `Please update your payment card before ${deadlineText} (${appUrl}/settings).`,
        "If unpaid after the grace deadline, your membership will be marked defaulted and no further weekly penalties will accrue.",
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "grace_warning",
    subject,
    textBody,
  });
}

export async function sendCancellationConfirmationEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  contractType: string;
  contractRef?: string | null;
  effectiveAt: Date;
}): Promise<SendEmailResult> {
  const isDe = params.locale === "de";
  const effectiveText = params.effectiveAt.toISOString();

  const subject = isDe
    ? "Kündigungsbestätigung (§ 312k BGB) — LOCKDIN"
    : "Cancellation Confirmation (§ 312k BGB) — LOCKDIN";

  const textBody = isDe
    ? [
        "Hiermit bestätigen wir den Eingang und die Wirksamkeit Ihrer Kündigung auf einem dauerhaften Datenträger (§ 312k Abs. 4 BGB).",
        "",
        `Vertragsart: ${params.contractType}`,
        params.contractRef ? `Referenz: ${params.contractRef}` : "Referenz: Kontoebene",
        `Wirksam ab: ${effectiveText}`,
      ].join("\n")
    : [
        "We confirm receipt and execution of your cancellation on a durable medium (§ 312k Abs. 4 BGB).",
        "",
        `Contract type: ${params.contractType}`,
        params.contractRef ? `Reference: ${params.contractRef}` : "Reference: Account-level",
        `Effective at: ${effectiveText}`,
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "cancellation_confirmation",
    subject,
    textBody,
  });
}

/**
 * Sends a single-use verification link for unauthenticated § 312k BGB cancellations (RT-H01).
 */
export async function sendCancellationVerificationEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale?: string | null;
  contractType: string;
  confirmUrl: string;
  cancellationId: string;
}): Promise<{ logId: string; status: string }> {
  const isDe = params.locale === "de";

  const subject = isDe
    ? "Kündigungsanfrage bestätigen (§ 312k BGB) — LOCKDIN"
    : "Confirm Cancellation Request (§ 312k BGB) — LOCKDIN";

  const textBody = isDe
    ? [
        "Es wurde eine Kündigungsanfrage (§ 312k BGB) für Ihre E-Mail-Adresse eingereicht.",
        "",
        `Vertragsart: ${params.contractType}`,
        `Vorgangs-ID: ${params.cancellationId}`,
        "",
        "Um die Kündigung zu bestätigen und auszuführen, öffnen Sie bitte den folgenden Link:",
        params.confirmUrl,
        "",
        "Wenn Sie diese Anfrage nicht gestellt haben, ignorieren Sie diese E-Mail.",
      ].join("\n")
    : [
        "A cancellation request (§ 312k BGB) was submitted for your email address.",
        "",
        `Contract type: ${params.contractType}`,
        `Reference ID: ${params.cancellationId}`,
        "",
        "To confirm and execute the cancellation, please open the link below:",
        params.confirmUrl,
        "",
        "If you did not submit this request, you can safely ignore this email.",
      ].join("\n");

  const res = await sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "cancellation_confirmation",
    subject,
    textBody,
  });

  return { logId: res.id, status: res.status };
}

export async function sendPasswordResetEmail(params: {
  userId?: string | null;
  toEmail: string;
  locale: LocaleCode;
  code: string;
  ttlMinutes?: number;
}): Promise<SendEmailResult> {
  const isDe = params.locale === "de";
  const ttl = params.ttlMinutes ?? 10;

  const subject = isDe
    ? "Ihr Passwort-Reset-Code — LOCKDIN"
    : "Your Password Reset Code — LOCKDIN";

  const textBody = isDe
    ? [
        `Ihr einmaliger Bestätigungscode zum Zurücksetzen Ihres Passworts lautet: ${params.code}`,
        `Der Code ist ${ttl} Minuten gültig und verfällt nach 5 Fehlversuchen oder sobald ein neuer Code angefordert wird.`,
        "Wenn Sie dies nicht angefordert haben, ignorieren Sie diese E-Mail.",
      ].join("\n")
    : [
        `Your one-time password reset code is: ${params.code}`,
        `This code expires in ${ttl} minutes and is invalidated after 5 failed attempts or when a new code is requested.`,
        "If you did not request this, you can safely ignore this email.",
      ].join("\n");

  return sendEmail({
    userId: params.userId,
    toEmail: params.toEmail,
    template: "password_reset",
    subject,
    textBody,
  });
}
