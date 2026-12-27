"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Gift, Globe, ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { getSafeNextPath } from "./safe-redirect";

const COMMON_TIMEZONES = [
  "Europe/Berlin",
  "Europe/Vienna",
  "Europe/Zurich",
  "Europe/Paris",
  "Europe/Madrid",
  "Europe/London",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
];

export function RegisterClient({
  nextParam,
  refParam,
}: {
  nextParam?: string;
  refParam?: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const safeNext = getSafeNextPath(nextParam, "/dashboard");
  const hasCustomNext = Boolean(nextParam && safeNext !== "/dashboard");
  const hasRefParam = Boolean(refParam && refParam.trim().length > 0);

  const defaultTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin";
    } catch {
      return "Europe/Berlin";
    }
  }, []);

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [timezone, setTimezone] = useState(defaultTz);
  const [showTimezoneSelect, setShowTimezoneSelect] = useState(false);
  const [referralCode, setReferralCode] = useState((refParam ?? "").trim().toUpperCase());
  const [showReferralInput, setShowReferralInput] = useState(hasRefParam);
  const [age18Confirmed, setAge18Confirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tzOptions = useMemo(
    () =>
      COMMON_TIMEZONES.includes(timezone) ? COMMON_TIMEZONES : [timezone, ...COMMON_TIMEZONES],
    [timezone]
  );

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (displayName.trim().length < 2) {
      setError(t.ui.auth.errDisplayName);
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setError(t.ui.auth.errEmail);
      return;
    }
    if (password.length < 8) {
      setError(t.ui.auth.errPasswordLen);
      return;
    }
    if (!age18Confirmed) {
      setError(t.auth.age18RequiredError);
      return;
    }
    if (!termsAccepted) {
      setError(t.auth.termsRequiredError);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim(),
          password,
          timezone,
          referralCode: referralCode.trim() || undefined,
          age18Confirmed: true,
          termsAccepted: true,
          privacyAccepted: true,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;

      if (!res.ok) {
        setError(data?.message || data?.error || t.common.errorGeneric);
        return;
      }

      router.push(safeNext);
      router.refresh();
    } catch {
      setError(t.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto w-full py-6 sm:py-10 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] font-mono-num text-[10px] font-bold text-[var(--accent-volt-text)]">
            <ShieldCheck className="w-3 h-3" />
            <span>{t.ui.auth.age18Badge}</span>
          </span>
          {hasRefParam && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--accent-volt-soft)] border border-[var(--accent-volt-border)] font-mono-num text-[10px] font-bold text-[var(--accent-volt-text)]">
              <Gift className="w-3 h-3" />
              <span>
                {t.ui.auth.refBadge}: {refParam!.trim().toUpperCase()}
              </span>
            </span>
          )}
        </div>
        <h1 className="font-display text-3xl font-bold text-[var(--text-primary)]">
          {t.auth.registerTitle}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t.auth.registerSubtitle}</p>
        {hasCustomNext && (
          <p className="text-xs font-mono-num text-[var(--accent-volt-text)]">
            {t.ui.auth.redirectNotice}
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="surface-panel p-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-name" className="text-xs font-semibold text-[var(--text-primary)]">
            {t.auth.displayNameLabel} <span className="text-[var(--accent-orange)]">*</span>
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t.auth.displayNamePlaceholder}
            className="input-dark"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-email" className="text-xs font-semibold text-[var(--text-primary)]">
            {t.auth.emailLabel} <span className="text-[var(--accent-orange)]">*</span>
          </label>
          <input
            id="reg-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t.auth.emailPlaceholder}
            className="input-dark"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="reg-password"
            className="text-xs font-semibold text-[var(--text-primary)]"
          >
            {t.auth.passwordLabel} <span className="text-[var(--accent-orange)]">*</span>
          </label>
          <div className="relative">
            <input
              id="reg-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t.auth.passwordPlaceholder}
              className="input-dark pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t.ui.auth.hidePassword : t.ui.auth.showPassword}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Collapsible Timezone & Optional Referral */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <button
            type="button"
            onClick={() => setShowTimezoneSelect((v) => !v)}
            className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <Globe className="w-3 h-3 shrink-0" />
            <span>
              {t.auth.timezoneLabel}:{" "}
              <span className="font-mono-num text-[var(--text-primary)]">{timezone}</span> ·{" "}
              <span className="text-[var(--accent-volt-text)] underline underline-offset-2">
                {t.auth.timezoneChange}
              </span>
            </span>
          </button>

          {!showReferralInput && (
            <button
              type="button"
              onClick={() => setShowReferralInput(true)}
              className="text-[var(--text-secondary)] hover:text-[var(--accent-volt-text)] underline underline-offset-2 cursor-pointer"
            >
              {t.auth.hasReferralLink}
            </button>
          )}
        </div>

        {showTimezoneSelect && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reg-tz" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.auth.timezoneLabel}
            </label>
            <select
              id="reg-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="input-dark font-mono-num text-xs"
            >
              {tzOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        )}

        {showReferralInput && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reg-ref" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.auth.referralCodeLabel}
            </label>
            <input
              id="reg-ref"
              type="text"
              value={referralCode}
              onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
              placeholder={t.auth.referralCodePlaceholder}
              className="input-dark font-mono-num uppercase"
            />
          </div>
        )}

        {/* Mandatory H-04 18+ confirmation + Terms/Privacy checkboxes */}
        <div className="surface-elevated p-3.5 flex flex-col gap-2.5 border border-[var(--border-subtle)]">
          <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer">
            <input
              type="checkbox"
              checked={age18Confirmed}
              onChange={(e) => setAge18Confirmed(e.target.checked)}
              required
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>
              {t.auth.age18Checkbox} <span className="text-[var(--accent-orange)]">*</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              required
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>
              {t.auth.termsPrivacyCheckbox}{" "}
              <span className="text-[var(--accent-orange)]">*</span>{" "}
              <span className="inline-flex flex-wrap gap-2 ml-1">
                <Link
                  href="/agb"
                  target="_blank"
                  className="text-[var(--accent-volt-text)] underline underline-offset-2"
                >
                  {t.ui.auth.readTerms}
                </Link>
                <Link
                  href="/datenschutz"
                  target="_blank"
                  className="text-[var(--accent-volt-text)] underline underline-offset-2"
                >
                  {t.ui.auth.readPrivacy}
                </Link>
              </span>
            </span>
          </label>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-3 text-xs text-[var(--accent-orange)] flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button type="submit" disabled={submitting} className="btn-volt w-full py-2.5 mt-1">
          <span>{submitting ? t.ui.auth.creatingAccount : t.auth.registerBtn}</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </form>

      <p className="text-center text-xs sm:text-sm text-[var(--text-secondary)]">
        {t.auth.haveAccount}{" "}
        <Link
          href={hasCustomNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login"}
          className="text-[var(--accent-volt-text)] font-semibold hover:underline"
        >
          {t.nav.login}
        </Link>
      </p>
    </div>
  );
}
