import React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Scale } from "lucide-react";
import { getConfig } from "@/lib/config";
import type { LocaleCode } from "@/db/schema";
import { de } from "@/lib/i18n/de";
import { en } from "@/lib/i18n/en";
import { AppShell } from "./AppShell";

export interface LegalPageFrameProps {
  locale: LocaleCode;
  badge: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export function LegalPageFrame({
  locale,
  badge,
  title,
  subtitle,
  children,
}: LegalPageFrameProps) {
  const config = getConfig();
  const t = locale === "de" ? de : en;
  const showSelfHostedWarning = !config.legal.isConfigured;

  return (
    <AppShell appMode={config.appMode}>
      <article className="max-w-4xl mx-auto flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t.legal.backHome}</span>
          </Link>
          <span className="font-mono-num text-[11px] px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            {t.legal.lastUpdated}: {t.legal.versionDate}
          </span>
        </div>

        <header className="surface-panel p-6 sm:p-8 flex flex-col gap-3">
          <div className="inline-flex items-center gap-2 self-start px-2.5 py-1 rounded bg-[var(--accent-volt-soft)] border border-[var(--accent-volt-border)] text-[var(--accent-volt-text)] font-mono-num text-[11px] font-semibold">
            <Scale className="w-3.5 h-3.5" />
            <span>{badge}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[var(--text-primary)] tracking-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-2xl">
              {subtitle}
            </p>
          )}
          {locale === "en" && (
            <p className="text-xs text-[var(--text-secondary)] pt-2 border-t border-[var(--border-subtle)]">
              {t.legal.germanPrevailsNotice}
            </p>
          )}
        </header>

        {showSelfHostedWarning && (
          <div
            role="note"
            className="rounded-xl border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-4 sm:p-5 flex items-start gap-3"
          >
            <AlertTriangle className="w-5 h-5 text-[var(--accent-orange)] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1 text-sm">
              <strong className="font-semibold text-[var(--text-primary)]">
                {t.legal.selfHostedBannerTitle}
              </strong>
              <p className="text-[var(--text-secondary)] text-xs sm:text-sm leading-relaxed">
                {t.legal.selfHostedBannerBody}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-5 text-sm leading-relaxed text-[var(--text-primary)]">
          {children}
        </div>
      </article>
    </AppShell>
  );
}
