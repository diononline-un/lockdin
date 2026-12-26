"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { getSafeNextPath } from "./safe-redirect";

export function LoginClient({ nextParam }: { nextParam?: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const safeNext = getSafeNextPath(nextParam, "/dashboard");
  const hasCustomNext = Boolean(nextParam && safeNext !== "/dashboard");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !email.includes("@")) {
      setError(t.ui.auth.errEmail);
      return;
    }
    if (!password) {
      setError(t.ui.auth.errPasswordLen);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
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
    <div className="max-w-md mx-auto w-full py-6 sm:py-12 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 rounded bg-[#111317] border border-white/10 font-mono-num text-[10px] font-bold text-[#C8FF00]">
          <Lock className="w-3 h-3" />
          <span>{t.brand.name}</span>
        </div>
        <h1 className="font-display text-3xl font-bold text-[#F4F6F8]">{t.auth.loginTitle}</h1>
        <p className="text-sm text-[#98A2B3]">{t.auth.loginSubtitle}</p>
        {hasCustomNext && (
          <p className="text-xs font-mono-num text-[#C8FF00]">{t.ui.auth.redirectNotice}</p>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="surface-panel p-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-email" className="text-xs font-semibold text-[#F4F6F8]">
            {t.auth.emailLabel}
          </label>
          <input
            id="login-email"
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
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="text-xs font-semibold text-[#F4F6F8]">
              {t.auth.passwordLabel}
            </label>
            <Link
              href="/forgot-password"
              className="text-xs text-[#98A2B3] hover:text-[#C8FF00] transition-colors"
            >
              {t.auth.forgotLink}
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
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
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#98A2B3] hover:text-[#F4F6F8] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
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

        <button type="submit" disabled={submitting} className="btn-volt w-full py-2.5 mt-1">
          <span>{submitting ? t.ui.auth.signingIn : t.auth.loginBtn}</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </form>

      <p className="text-center text-xs sm:text-sm text-[#98A2B3]">
        {t.auth.noAccount}{" "}
        <Link
          href={hasCustomNext ? `/register?next=${encodeURIComponent(safeNext)}` : "/register"}
          className="text-[#C8FF00] font-semibold hover:underline"
        >
          {t.nav.register}
        </Link>
      </p>
    </div>
  );
}
