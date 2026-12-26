"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Mail } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function ForgotPasswordClient() {
  const { t } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRequestOtp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !email.includes("@")) {
      setError(t.ui.auth.errEmail);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      // Never read or display any devCode in client UI.
      setStep(2);
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError(t.ui.auth.errOtp);
      return;
    }
    if (newPassword.length < 8) {
      setError(t.ui.auth.errPasswordLen);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          code: code.trim(),
          newPassword,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      setStep(3);
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto w-full py-6 sm:py-12 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded bg-[#111317] border border-white/10 font-mono-num text-[10px] font-bold text-[#C8FF00]">
          <KeyRound className="w-3 h-3" />
          <span>{step === 1 ? t.ui.auth.step1Label : t.ui.auth.step2Label}</span>
        </div>
        <h1 className="font-display text-3xl font-bold text-[#F4F6F8]">{t.auth.forgotTitle}</h1>
        <p className="text-sm text-[#98A2B3]">{t.auth.forgotSubtitle}</p>
      </div>

      {step === 1 && (
        <form
          onSubmit={handleRequestOtp}
          noValidate
          className="surface-panel p-6 flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="fp-email" className="text-xs font-semibold text-[#F4F6F8]">
              {t.auth.emailLabel}
            </label>
            <input
              id="fp-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t.auth.emailPlaceholder}
              className="input-dark"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs text-[#FF5A1F] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={submitting} className="btn-volt w-full py-2.5">
            <Mail className="w-4 h-4 shrink-0" />
            <span>{submitting ? t.ui.auth.sendingCode : t.auth.sendOtpBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => setStep(2)}
            className="text-xs text-[#98A2B3] hover:text-[#F4F6F8] underline-offset-2 hover:underline cursor-pointer"
          >
            {t.ui.auth.haveCodeBtn}
          </button>
        </form>
      )}

      {step === 2 && (
        <form
          onSubmit={handleResetPassword}
          noValidate
          className="surface-panel p-6 flex flex-col gap-4"
        >
          <div className="surface-elevated p-3 text-xs text-[#98A2B3] leading-relaxed">
            {t.auth.otpSentNotice}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="fp-email-2" className="text-xs font-semibold text-[#F4F6F8]">
              {t.auth.emailLabel}
            </label>
            <input
              id="fp-email-2"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t.auth.emailPlaceholder}
              className="input-dark"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="fp-otp" className="text-xs font-semibold text-[#F4F6F8]">
              {t.auth.otpLabel}
            </label>
            <input
              id="fp-otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder={t.auth.otpPlaceholder}
              className="input-dark font-mono-num tracking-[0.25em] text-center text-base"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="fp-new-pw" className="text-xs font-semibold text-[#F4F6F8]">
              {t.auth.newPasswordLabel}
            </label>
            <input
              id="fp-new-pw"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t.auth.passwordPlaceholder}
              className="input-dark"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#FF5A1F]/45 bg-[#FF5A1F]/12 p-3 text-xs text-[#FF5A1F] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={submitting} className="btn-volt w-full py-2.5">
            <span>{submitting ? t.ui.auth.updatingPassword : t.auth.resetPasswordBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setStep(1);
              setError(null);
            }}
            className="text-xs text-[#98A2B3] hover:text-[#F4F6F8] cursor-pointer"
          >
            {t.ui.auth.changeEmail}
          </button>
        </form>
      )}

      {step === 3 && (
        <div
          role="status"
          className="surface-panel p-6 flex flex-col gap-4 border-[#C8FF00]/35"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#C8FF00] shrink-0 mt-0.5" />
            <p className="text-sm text-[#F4F6F8] leading-relaxed">{t.auth.resetSuccessNotice}</p>
          </div>
          <Link href="/login" className="btn-volt w-full py-2.5">
            {t.auth.loginBtn}
          </Link>
        </div>
      )}

      <Link
        href="/login"
        className="inline-flex items-center justify-center gap-1.5 text-xs text-[#98A2B3] hover:text-[#F4F6F8]"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>{t.ui.auth.backToLogin}</span>
      </Link>
    </div>
  );
}
