"use client";

import React from "react";
import Link from "next/link";
import { FileWarning } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";

export interface LegalFooterProps {
  appMode?: "selfhosted" | "hosted";
  withMobileNavPadding?: boolean;
  className?: string;
}

/**
 * Mandatory statutory EU/DE legal footer rendered across ALL pages (incl. auth flows)
 * with the prominent § 312k BGB cancellation link ("Verträge hier kündigen").
 */
export function LegalFooter({
  appMode = "selfhosted",
  withMobileNavPadding = false,
  className,
}: LegalFooterProps) {
  const { locale, t } = useI18n();

  return (
    <footer
      className={cn(
        "border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 sm:px-6 py-6",
        withMobileNavPadding ? "pb-24 md:pb-6" : "pb-8 sm:pb-6",
        className
      )}
    >
      <div className="max-w-7xl mx-auto flex flex-col gap-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="font-display text-sm font-bold tracking-tight text-[var(--text-primary)]">
              {t.brand.name}{" "}
              <span className="font-mono-num text-[10px] font-semibold px-1.5 py-0.5 ml-1.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] align-middle">
                {appMode === "hosted" ? t.brand.hosted : t.brand.selfHosted}
              </span>
            </span>
            <span className="text-xs text-[var(--text-secondary)]">
              {t.footer.mitNotice} · {t.brand.tagline}
            </span>
          </div>

          <Link
            href="/cancel"
            aria-label={t.footer.cancelAria}
            className="inline-flex items-center justify-center gap-2 self-start lg:self-auto px-3.5 py-2 rounded-[10px] border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] text-[var(--accent-orange)] hover:bg-[var(--accent-orange-soft-hover)] hover:border-[var(--accent-orange-border-hover)] transition-colors text-xs sm:text-sm font-bold whitespace-nowrap"
          >
            <FileWarning className="w-4 h-4 shrink-0" />
            <span>{t.footer.cancelContracts}</span>
          </Link>
        </div>

        <nav
          aria-label={locale === "de" ? "Rechtliches & Footer" : "Legal & Footer"}
          className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-4 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link href="/impressum" className="hover:text-[var(--text-primary)] transition-colors">
              {t.footer.impressum}
            </Link>
            <Link href="/datenschutz" className="hover:text-[var(--text-primary)] transition-colors">
              {t.footer.datenschutz}
            </Link>
            <Link href="/agb" className="hover:text-[var(--text-primary)] transition-colors">
              {t.footer.agb}
            </Link>
            <Link href="/widerruf" className="hover:text-[var(--text-primary)] transition-colors">
              {t.footer.widerruf}
            </Link>
            <Link href="/cancel" className="text-[var(--accent-orange)] hover:underline font-medium">
              {t.footer.cancelContracts}
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono-num text-[11px] text-[var(--text-muted)]">
            <Link href="/leaderboard" className="hover:text-[var(--text-secondary)] transition-colors">
              {t.footer.leaderboard}
            </Link>
            <Link href="/wall-of-shame" className="hover:text-[var(--text-secondary)] transition-colors">
              {t.footer.wallOfShame}
            </Link>
            <span>© {new Date().getFullYear()} LOCKDIN</span>
          </div>
        </nav>
      </div>
    </footer>
  );
}
