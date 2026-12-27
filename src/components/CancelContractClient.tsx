"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, FileWarning, Mail, Trash2 } from "lucide-react";
import type { ContractType } from "@/db/schema";
import { useI18n } from "@/lib/i18n";

export interface CancelContractClientProps {
  operatorName: string;
  initialEmail?: string;
  confirmId?: string;
  confirmToken?: string;
}

interface CancellationConfirmation {
  id: string;
  email: string;
  contractType: ContractType;
  contractRef?: string | null;
  effectiveAt: string;
  createdAt: string;
  requiresEmailConfirmation?: boolean;
}

interface TokenConfirmedReceipt {
  id: string;
  confirmedAt: string;
  effectiveAt: string;
  activeLimPactsCount?: number;
  activeLimPactNotice?: string | null;
}

export function CancelContractClient({
  operatorName,
  initialEmail = "",
  confirmId,
  confirmToken,
}: CancelContractClientProps) {
  const { locale, t } = useI18n();
  const [email, setEmail] = useState(initialEmail);
  const [contractType, setContractType] = useState<ContractType>("season_pass");
  const [contractRef, setContractRef] = useState("");
  const [effectiveTiming, setEffectiveTiming] = useState<"end_of_term" | "immediate">(
    "end_of_term"
  );
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<CancellationConfirmation | null>(null);
  const [confirmingToken, setConfirmingToken] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [dismissedConfirm, setDismissedConfirm] = useState(false);
  const [confirmedReceipt, setConfirmedReceipt] = useState<TokenConfirmedReceipt | null>(null);

  const contractTypeLabel = (type: ContractType) => {
    if (type === "season_pass") return t.cancel.contractTypes.season_pass;
    if (type === "commitment_pass") return t.cancel.contractTypes.commitment_pass;
    if (type === "lim_pact") return t.cancel.contractTypes.lim_pact;
    return t.cancel.contractTypes.account_membership;
  };

  const formatTimestamp = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(d);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError(t.cancel.errorEmailRequired);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/account/cancel-contract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmedEmail,
          contractType,
          contractRef: contractRef.trim() || undefined,
          effectiveTiming,
          reason: reason.trim() || undefined,
        }),
      });

      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          (typeof payload?.message === "string" && payload.message) ||
          (typeof payload?.error === "string" && payload.error) ||
          t.common.errorGeneric;
        setError(message);
        return;
      }

      const nowIso = new Date().toISOString();
      const confirmationId =
        (typeof payload?.confirmationId === "string" && payload.confirmationId) ||
        (typeof payload?.id === "string" && payload.id) ||
        (payload?.cancellation &&
        typeof payload.cancellation === "object" &&
        typeof (payload.cancellation as Record<string, unknown>).id === "string"
          ? ((payload.cancellation as Record<string, unknown>).id as string)
          : "PENDING-REF");

      const effectiveAt =
        (typeof payload?.effectiveAt === "string" && payload.effectiveAt) ||
        (payload?.cancellation &&
        typeof payload.cancellation === "object" &&
        typeof (payload.cancellation as Record<string, unknown>).effectiveAt === "string"
          ? ((payload.cancellation as Record<string, unknown>).effectiveAt as string)
          : nowIso);

      const createdAt =
        (typeof payload?.createdAt === "string" && payload.createdAt) ||
        (payload?.cancellation &&
        typeof payload.cancellation === "object" &&
        typeof (payload.cancellation as Record<string, unknown>).createdAt === "string"
          ? ((payload.cancellation as Record<string, unknown>).createdAt as string)
          : nowIso);

      const requiresEmailConfirmation = payload?.requiresEmailConfirmation === true;

      setConfirmation({
        id: confirmationId,
        email: trimmedEmail,
        contractType,
        contractRef: contractRef.trim() || null,
        effectiveAt,
        createdAt,
        requiresEmailConfirmation,
      });
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmToken = async () => {
    if (!confirmId || !confirmToken) return;
    setConfirmError(null);
    setConfirmingToken(true);
    try {
      const response = await fetch("/api/account/cancel-contract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cancellationId: confirmId,
          confirmToken,
        }),
      });

      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          (typeof payload?.message === "string" && payload.message) ||
          (typeof payload?.error === "string" && payload.error) ||
          t.common.errorGeneric;
        setConfirmError(message);
        return;
      }

      const nowIso = new Date().toISOString();
      setConfirmedReceipt({
        id:
          (typeof payload?.confirmationId === "string" && payload.confirmationId) ||
          (typeof payload?.cancellationId === "string" && payload.cancellationId) ||
          confirmId,
        confirmedAt:
          (typeof payload?.confirmedAt === "string" && payload.confirmedAt) || nowIso,
        effectiveAt:
          (typeof payload?.effectiveAt === "string" && payload.effectiveAt) || nowIso,
        activeLimPactsCount:
          typeof payload?.activeLimPactsCount === "number"
            ? payload.activeLimPactsCount
            : undefined,
        activeLimPactNotice:
          typeof payload?.activeLimPactNotice === "string"
            ? payload.activeLimPactNotice
            : null,
      });
    } catch {
      setConfirmError(t.common.networkError);
    } finally {
      setConfirmingToken(false);
    }
  };

  if (confirmedReceipt) {
    return (
      <div className="flex flex-col gap-5">
        <section
          role="status"
          aria-live="polite"
          className="surface-panel p-6 sm:p-8 border-[var(--accent-volt-border)] flex flex-col gap-5"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                {locale === "de"
                  ? "Kündigung endgültig bestätigt"
                  : "Cancellation confirmed"}
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {locale === "de"
                  ? "Deine Vertragskündigung wurde ausgeführt. Eine endgültige Kündigungsbestätigung auf einem dauerhaften Datenträger (§ 312k Abs. 6 BGB) wurde per E-Mail versendet."
                  : "Your contract cancellation has been executed. A final durable-medium confirmation email (§ 312k Abs. 6 BGB) has been sent."}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="surface-elevated p-4 sm:col-span-2 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.confirmationIdLabel}
              </dt>
              <dd className="font-mono-num font-bold text-[var(--accent-volt-text)] break-all">
                {confirmedReceipt.id}
              </dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.timestampLabel}
              </dt>
              <dd className="font-mono-num text-[var(--text-primary)]">
                {formatTimestamp(confirmedReceipt.confirmedAt)}
              </dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.effectiveAtLabel}
              </dt>
              <dd className="font-mono-num text-[var(--text-primary)]">
                {formatTimestamp(confirmedReceipt.effectiveAt)}
              </dd>
            </div>
          </dl>

          {confirmedReceipt.activeLimPactNotice && (
            <div className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3.5 text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
              {confirmedReceipt.activeLimPactNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link href="/" className="btn-ghost text-sm">
              {t.legal.backHome}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (confirmId && confirmToken && !dismissedConfirm) {
    return (
      <div className="flex flex-col gap-5">
        <section className="surface-panel p-6 sm:p-8 border-[var(--accent-orange-border)] flex flex-col gap-5">
          <div className="flex items-start gap-3">
            <FileWarning className="w-6 h-6 text-[var(--accent-orange)] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                {locale === "de"
                  ? "Kündigung bestätigen (§ 312k BGB)"
                  : "Confirm cancellation (§ 312k BGB)"}
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {locale === "de"
                  ? "Zum Schutz vor automatischen Link-Scannern wird deine Kündigung erst durch Klick auf die folgende Schaltfläche endgültig ausgeführt."
                  : "To protect against automated link scanners, your cancellation is executed only when you click the button below."}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.summaryContractPartner}
              </dt>
              <dd className="text-[var(--text-primary)] font-medium">{operatorName}</dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.confirmationIdLabel}
              </dt>
              <dd className="font-mono-num text-[var(--accent-volt-text)] break-all">{confirmId}</dd>
            </div>
          </dl>

          {confirmError && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3 text-xs sm:text-sm text-[var(--accent-orange)] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{confirmError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={confirmingToken}
              onClick={handleConfirmToken}
              className="btn-danger text-sm sm:text-base py-3 px-6 w-full sm:w-auto"
            >
              <FileWarning className="w-4 h-4 shrink-0" />
              <span>
                {confirmingToken
                  ? t.cancel.submittingBtn
                  : locale === "de"
                    ? "Kündigung endgültig bestätigen"
                    : "Confirm cancellation now"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedConfirm(true)}
              className="btn-ghost text-sm"
            >
              {t.cancel.newCancellationBtn}
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (confirmation) {
    return (
      <div className="flex flex-col gap-5">
        <section
          role="status"
          aria-live="polite"
          className="surface-panel p-6 sm:p-8 border-[var(--accent-volt-border)] flex flex-col gap-5"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                {t.cancel.successTitle}
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{t.cancel.successBody}</p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.confirmationIdLabel}
              </dt>
              <dd className="font-mono-num font-bold text-[var(--accent-volt-text)] break-all">
                {confirmation.id}
              </dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.timestampLabel}
              </dt>
              <dd className="font-mono-num text-[var(--text-primary)]">
                {formatTimestamp(confirmation.createdAt)}
              </dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.contractTypeConfirmedLabel}
              </dt>
              <dd className="text-[var(--text-primary)] font-medium">
                {contractTypeLabel(confirmation.contractType)}
              </dd>
            </div>
            <div className="surface-elevated p-4 flex flex-col gap-1">
              <dt className="text-[11px] font-mono-num uppercase text-[var(--text-secondary)]">
                {t.cancel.effectiveAtLabel}
              </dt>
              <dd className="font-mono-num text-[var(--text-primary)]">
                {formatTimestamp(confirmation.effectiveAt)}
              </dd>
            </div>
            <div className="surface-elevated p-4 sm:col-span-2 flex items-center gap-2.5">
              <Mail className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0" />
              <div className="text-xs sm:text-sm">
                <span className="text-[var(--text-secondary)]">{t.cancel.emailSentLabel}: </span>
                <span className="font-mono-num text-[var(--text-primary)] break-all">
                  {confirmation.email}
                </span>
              </div>
            </div>
          </dl>

          {confirmation.requiresEmailConfirmation && (
            <div className="rounded-lg border border-[var(--accent-volt-border)] bg-[var(--accent-volt-soft)] p-3.5 text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
              {locale === "de"
                ? "Falls ein Konto mit dieser E-Mail existiert, öffne bitte den Bestätigungslink in deiner E-Mail, um die Kündigung endgültig abzuschließen."
                : "If an account exists for this email, please open the confirmation link sent to your inbox to finalize the cancellation."}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setConfirmation(null);
                setContractRef("");
                setReason("");
              }}
              className="btn-ghost text-sm"
            >
              {t.cancel.newCancellationBtn}
            </button>
            <Link href="/" className="text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              {t.legal.backHome}
            </Link>
          </div>
        </section>

        <section className="surface-panel p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <Trash2 className="w-5 h-5 text-[var(--text-secondary)] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                {t.cancel.separateGdprTitle}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.cancel.separateGdprBody}</p>
            </div>
          </div>
          <Link href="/settings" className="btn-ghost text-xs whitespace-nowrap shrink-0">
            {t.cancel.separateGdprLink}
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="surface-panel p-6 sm:p-8 flex flex-col gap-5"
      >
        <div className="surface-elevated p-3.5 text-xs sm:text-sm text-[var(--text-secondary)] flex items-center gap-2.5">
          <FileWarning className="w-4 h-4 text-[var(--accent-orange)] shrink-0" />
          <span>{t.cancel.noLoginNote}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="cancel-email" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.cancel.emailLabel} <span className="text-[var(--accent-orange)]">*</span>
            </label>
            <input
              id="cancel-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t.cancel.emailPlaceholder}
              className="input-dark"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="cancel-type" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.cancel.contractTypeLabel} <span className="text-[var(--accent-orange)]">*</span>
            </label>
            <select
              id="cancel-type"
              name="contractType"
              value={contractType}
              onChange={(e) => setContractType(e.target.value as ContractType)}
              className="input-dark"
            >
              <option value="season_pass">{t.cancel.contractTypes.season_pass}</option>
              <option value="commitment_pass">{t.cancel.contractTypes.commitment_pass}</option>
              <option value="lim_pact">{t.cancel.contractTypes.lim_pact}</option>
              <option value="account_membership">{t.cancel.contractTypes.account_membership}</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="cancel-timing" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.cancel.timingLabel} <span className="text-[var(--accent-orange)]">*</span>
            </label>
            <select
              id="cancel-timing"
              name="effectiveTiming"
              value={effectiveTiming}
              onChange={(e) =>
                setEffectiveTiming(e.target.value === "immediate" ? "immediate" : "end_of_term")
              }
              className="input-dark"
            >
              <option value="end_of_term">{t.cancel.timingOptions.end_of_term}</option>
              <option value="immediate">{t.cancel.timingOptions.immediate}</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="cancel-ref" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.cancel.contractRefLabel}
            </label>
            <input
              id="cancel-ref"
              name="contractRef"
              type="text"
              value={contractRef}
              onChange={(e) => setContractRef(e.target.value)}
              placeholder={t.cancel.contractRefPlaceholder}
              className="input-dark font-mono-num"
            />
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="cancel-reason" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.cancel.reasonLabel}
            </label>
            <textarea
              id="cancel-reason"
              name="reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t.cancel.reasonPlaceholder}
              className="input-dark resize-y"
            />
          </div>
        </div>

        <div className="surface-elevated p-4 border border-[var(--border-subtle)] flex flex-col gap-2 text-xs text-[var(--text-secondary)]">
          <span className="font-mono-num text-[11px] uppercase tracking-wider text-[var(--text-primary)] font-semibold">
            {t.cancel.summaryHeading}
          </span>
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.cancel.summaryContractPartner}:</span>
            <span className="text-[var(--text-primary)] font-medium">{operatorName}</span>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.cancel.contractTypeLabel}:</span>
            <span className="text-[var(--text-primary)] font-medium">{contractTypeLabel(contractType)}</span>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <span>{t.cancel.timingLabel}:</span>
            <span className="text-[var(--text-primary)] font-medium">
              {effectiveTiming === "immediate"
                ? t.cancel.timingOptions.immediate
                : t.cancel.timingOptions.end_of_term}
            </span>
          </div>
          <p className="pt-2 border-t border-[var(--border-subtle)] leading-relaxed">
            {t.cancel.summaryNotice}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3 text-xs sm:text-sm text-[var(--accent-orange)] flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="btn-danger text-sm sm:text-base py-3 px-6 w-full sm:w-auto"
          >
            <FileWarning className="w-4 h-4 shrink-0" />
            <span>{submitting ? t.cancel.submittingBtn : t.cancel.confirmBtn}</span>
          </button>
          <Link
            href="/widerruf"
            className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline-offset-2 hover:underline text-center sm:text-right"
          >
            {t.footer.widerruf}
          </Link>
        </div>
      </form>

      <section className="surface-panel p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <Trash2 className="w-5 h-5 text-[var(--text-secondary)] shrink-0 mt-0.5" />
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              {t.cancel.separateGdprTitle}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.cancel.separateGdprBody}</p>
          </div>
        </div>
        <Link href="/settings" className="btn-ghost text-xs whitespace-nowrap shrink-0">
          {t.cancel.separateGdprLink}
        </Link>
      </section>
    </div>
  );
}
