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
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#98A2B3] hover:text-[#F4F6F8] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t.legal.backHome}</span>
          </Link>
          <span className="font-mono-num text-[11px] px-2.5 py-1 rounded bg-[#111317] border border-white/10 text-[#98A2B3]">
            {t.legal.lastUpdated}: {t.legal.versionDate}
          </span>
        </div>

        <header className="surface-panel p-6 sm:p-8 flex flex-col gap-3">
          <div className="inline-flex items-center gap-2 self-start px-2.5 py-1 rounded bg-[#C8FF00]/10 border border-[#C8FF00]/25 text-[#C8FF00] font-mono-num text-[11px] font-semibold">
            <Scale className="w-3.5 h-3.5" />
            <span>{badge}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#F4F6F8] tracking-tight">
            {title}
          </h1>
          {subtitle && <p className="text-sm sm:text-base text-[#98A2B3] max-w-2xl">{subtitle}</p>}
          {locale === "en" && (
            <p className="text-xs text-[#98A2B3] pt-2 border-t border-white/[0.06]">
              {t.legal.germanPrevailsNotice}
            </p>
          )}
        </header>

        {showSelfHostedWarning && (
          <div
            role="note"
            className="rounded-xl border border-[#FF5A1F]/40 bg-[#FF5A1F]/10 p-4 sm:p-5 flex items-start gap-3"
          >
            <AlertTriangle className="w-5 h-5 text-[#FF5A1F] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1 text-sm">
              <strong className="font-semibold text-[#F4F6F8]">
                {t.legal.selfHostedBannerTitle}
              </strong>
              <p className="text-[#F4F6F8]/80 text-xs sm:text-sm leading-relaxed">
                {t.legal.selfHostedBannerBody}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-5 text-sm leading-relaxed text-[#F4F6F8]/90">
          {children}
        </div>
      </article>
    </AppShell>
  );
}
