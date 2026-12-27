"use client";

import React, { useMemo, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { CardElement, Elements, useElements, useStripe } from "@stripe/react-stripe-js";
import { AlertCircle, CheckCircle2, CreditCard } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "./ThemeProvider";

interface InnerCardFormProps {
  onSaved: () => void;
}

function InnerCardForm({ onSaved }: InnerCardFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const { t } = useI18n();
  const { theme } = useTheme();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const isLight = theme === "light";

  const cardOptions = useMemo(
    () => ({
      hidePostalCode: false,
      style: {
        base: {
          color: isLight ? "#0F172A" : "#F4F6F8",
          iconColor: isLight ? "#475569" : "#98A2B3",
          fontFamily: "JetBrains Mono, monospace",
          fontSize: "14px",
          "::placeholder": { color: isLight ? "#64748B" : "#667085" },
        },
        invalid: {
          color: isLight ? "#C2410C" : "#FF5A1F",
          iconColor: isLight ? "#C2410C" : "#FF5A1F",
        },
      },
    }),
    [isLight]
  );

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setError(null);
    setSuccess(false);
    setSubmitting(true);

    try {
      const setupRes = await fetch("/api/hosted/lim/setup-intent", { method: "POST" });
      const setupData = (await setupRes.json().catch(() => null)) as {
        setupIntentId?: string;
        clientSecret?: string;
        message?: string;
        error?: string;
      } | null;

      if (!setupRes.ok || !setupData?.clientSecret) {
        setError(setupData?.message || setupData?.error || t.common.errorGeneric);
        return;
      }

      const card = elements.getElement(CardElement);
      if (!card) {
        setError(t.common.errorGeneric);
        return;
      }

      const result = await stripe.confirmCardSetup(setupData.clientSecret, {
        payment_method: { card },
      });

      if (result.error) {
        setError(result.error.message || t.common.errorGeneric);
        return;
      }

      const setupIntentId = result.setupIntent?.id ?? setupData.setupIntentId;

      if (!setupIntentId) {
        setError(t.common.errorGeneric);
        return;
      }

      const confirmRes = await fetch("/api/hosted/lim/setup-intent", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupIntentId }),
      });
      if (!confirmRes.ok) {
        const errBody = (await confirmRes.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setError(errBody?.message || errBody?.error || t.common.errorGeneric);
        return;
      }

      setSuccess(true);
      onSaved();
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-3">
      <label className="text-xs font-semibold text-[var(--text-primary)]">
        {t.ui.settings.cardNumberLabel}
      </label>
      <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-3">
        <CardElement options={cardOptions} />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-2.5 text-xs text-[var(--accent-orange)] flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="rounded-lg border border-[var(--accent-volt-border)] bg-[var(--accent-volt-soft)] p-2.5 text-xs text-[var(--accent-volt-text)] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{t.ui.settings.cardReady}</span>
        </div>
      )}

      <button type="submit" disabled={!stripe || submitting} className="btn-volt text-xs py-2.5 self-start">
        <CreditCard className="w-3.5 h-3.5" />
        <span>{submitting ? t.common.saving : t.ui.settings.saveCardBtn}</span>
      </button>
    </form>
  );
}

export function StripeCardElement({
  publishableKey,
  mockMode,
  onSaved,
}: {
  publishableKey: string | null;
  mockMode: boolean;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [mockBusy, setMockBusy] = useState(false);
  const [mockErr, setMockErr] = useState<string | null>(null);
  const [mockOk, setMockOk] = useState(false);

  const stripePromise = useMemo(
    () => (!mockMode && publishableKey ? loadStripe(publishableKey) : null),
    [mockMode, publishableKey]
  );

  if (mockMode || !stripePromise) {
    const handleMockSave = async () => {
      setMockErr(null);
      setMockOk(false);
      setMockBusy(true);
      try {
        const postRes = await fetch("/api/hosted/lim/setup-intent", { method: "POST" });
        const postData = (await postRes.json().catch(() => null)) as {
          setupIntentId?: string;
          message?: string;
          error?: string;
        } | null;
        if (!postRes.ok || !postData?.setupIntentId) {
          setMockErr(postData?.message || postData?.error || t.common.errorGeneric);
          return;
        }
        const res = await fetch("/api/hosted/lim/setup-intent", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setupIntentId: postData.setupIntentId,
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            message?: string;
            error?: string;
          } | null;
          setMockErr(body?.message || body?.error || t.common.errorGeneric);
          return;
        }
        setMockOk(true);
        onSaved();
      } catch {
        setMockErr(t.common.networkError);
      } finally {
        setMockBusy(false);
      }
    };

    return (
      <div className="surface-elevated p-4 flex flex-col gap-3">
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.ui.settings.mockStripeNote}</p>
        {mockErr && <p className="text-xs text-[var(--accent-orange)]">{mockErr}</p>}
        {mockOk && (
          <p className="text-xs text-[var(--accent-volt-text)] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {t.ui.settings.cardReady}
          </p>
        )}
        <button
          type="button"
          onClick={handleMockSave}
          disabled={mockBusy}
          className="btn-ghost text-xs py-2 self-start"
        >
          <CreditCard className="w-3.5 h-3.5 text-[var(--accent-volt-text)]" />
          <span>{mockBusy ? t.common.saving : t.ui.settings.mockTestCard}</span>
        </button>
      </div>
    );
  }

  return (
    <Elements stripe={stripePromise}>
      <InnerCardForm onSaved={onSaved} />
    </Elements>
  );
}
