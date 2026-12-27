"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileWarning,
  Globe,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Skull,
  Sun,
  Trophy,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";
import { LegalFooter } from "./LegalFooter";
import { useTheme } from "./ThemeProvider";

export interface AppShellUser {
  displayName: string;
  avatarInitials?: string;
  email?: string;
}

export function LockdinMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="5"
        fill="#090A0C"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="1"
      />
      <rect x="4" y="15.5" width="16" height="3.6" rx="1" fill="#C8FF00" />
      <rect x="4" y="10.2" width="16" height="3.6" rx="1" fill="#C8FF00" />
      <rect x="4" y="4.9" width="16" height="3.6" rx="1" fill="#F4F6F8" fillOpacity="0.22" />
      <rect x="4" y="4.9" width="10" height="3.6" rx="1" fill="#C8FF00" />
    </svg>
  );
}

function getInitials(user: AppShellUser): string {
  if (user.avatarInitials && user.avatarInitials.trim().length > 0) {
    return user.avatarInitials.trim().slice(0, 2).toUpperCase();
  }
  const parts = user.displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return user.displayName.slice(0, 2).toUpperCase() || "LD";
}

export function AppShell({
  children,
  appMode = "selfhosted",
  user = null,
  hideHeaderNav = false,
}: {
  children: React.ReactNode;
  appMode?: "selfhosted" | "hosted";
  user?: AppShellUser | null;
  hideHeaderNav?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setLoggingOut(false);
      setMobileMenuOpen(false);
      router.push("/");
      router.refresh();
    }
  };

  const privateNavItems = [
    { href: "/dashboard", label: t.nav.dashboard, icon: LayoutGrid },
    { href: "/pacts/new", label: t.nav.newPact, icon: Plus },
    { href: "/settings", label: t.nav.settings, icon: Settings },
  ];

  const publicNavItems = [
    { href: "/leaderboard", label: t.nav.leaderboard, icon: Trophy },
    { href: "/wall-of-shame", label: t.nav.wallOfShame, icon: Skull },
  ];

  const desktopNav = user ? [...privateNavItems, ...publicNavItems] : publicNavItems;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--header-bg)] backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-6 min-w-0">
            <Link
              href={user ? "/dashboard" : "/"}
              className="flex items-center gap-2 sm:gap-2.5 shrink-0"
              onClick={() => setMobileMenuOpen(false)}
            >
              <LockdinMark size={24} />
              <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]">
                {t.brand.name}
              </span>
              <span className="hidden lg:inline-block font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                {appMode === "hosted" ? t.brand.hosted : t.brand.selfHosted}
              </span>
            </Link>

            {!hideHeaderNav && (
              <nav className="hidden md:flex items-center gap-1" aria-label={t.nav.mainAria}>
                {desktopNav.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap",
                        active
                          ? "bg-[var(--bg-active)] text-[var(--accent-volt-text)] font-semibold"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                      )}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex items-center justify-center p-1.5 sm:px-2 sm:py-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors cursor-pointer shrink-0"
              aria-label={t.common.toggleTheme}
              title={theme === "dark" ? t.common.themeLight : t.common.themeDark}
            >
              {theme === "dark" ? (
                <Sun className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Moon className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setLocale(locale === "en" ? "de" : "en")}
              className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-mono-num font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors cursor-pointer shrink-0"
              aria-label={t.nav.toggleLanguageAria}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{locale.toUpperCase()}</span>
            </button>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href="/settings"
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-panel)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
                >
                  <span className="w-5 h-5 rounded-full bg-[var(--accent-volt)] text-[var(--accent-volt-ink)] font-mono-num text-[10px] font-bold flex items-center justify-center shrink-0">
                    {getInitials(user)}
                  </span>
                  <span className="text-xs font-semibold text-[var(--text-primary)] max-w-[120px] truncate">
                    {user.displayName}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] border border-transparent hover:border-[var(--border-subtle)] transition-colors cursor-pointer disabled:opacity-50"
                  aria-label={t.nav.logout}
                  title={t.nav.logout}
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href="/login"
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                >
                  {t.nav.login}
                </Link>
                <Link
                  href="/register"
                  className="btn-volt text-xs sm:text-sm py-1.5 px-3.5 whitespace-nowrap"
                >
                  {t.nav.register}
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="md:hidden p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] cursor-pointer"
              aria-label={mobileMenuOpen ? t.nav.closeMenu : t.nav.openMenu}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-4 flex flex-col gap-2">
            {!hideHeaderNav &&
              desktopNav.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                      active
                        ? "bg-[var(--bg-active)] text-[var(--accent-volt-text)] font-semibold"
                        : "text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

            <div className="border-t border-[var(--border-subtle)] my-1 pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] text-left cursor-pointer"
                aria-label={t.common.toggleTheme}
              >
                <span className="flex items-center gap-2.5">
                  {theme === "dark" ? (
                    <Sun className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                  ) : (
                    <Moon className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                  )}
                  <span>{t.common.toggleTheme}</span>
                </span>
                <span className="font-mono-num text-xs text-[var(--text-secondary)]">
                  {theme === "dark" ? t.common.themeDark : t.common.themeLight}
                </span>
              </button>

              {user ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] text-left cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{t.nav.logout}</span>
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="btn-ghost text-sm py-2"
                  >
                    {t.nav.login}
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileMenuOpen(false)}
                    className="btn-volt text-sm py-2"
                  >
                    {t.nav.register}
                  </Link>
                </div>
              )}

              <Link
                href="/cancel"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-[var(--accent-orange)] bg-[var(--accent-orange-soft)] border border-[var(--accent-orange-border)]"
              >
                <FileWarning className="w-4 h-4 shrink-0" />
                <span>{t.footer.cancelContracts}</span>
              </Link>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {children}
      </main>

      <LegalFooter appMode={appMode} withMobileNavPadding={Boolean(user)} />

      {user && (
        <nav
          className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--header-bg)] backdrop-blur-md"
          aria-label={t.nav.mobileAria}
        >
          <div className="grid grid-cols-5 h-16">
            {[
              { href: "/dashboard", label: t.nav.dashboard, icon: LayoutGrid },
              { href: "/pacts/new", label: t.nav.mobileShortNew, icon: Plus },
              { href: "/leaderboard", label: t.nav.mobileShortRanks, icon: Trophy },
              { href: "/wall-of-shame", label: t.nav.mobileShortShame, icon: Skull },
              { href: "/settings", label: t.nav.mobileShortSettings, icon: Settings },
            ].map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
                    active ? "text-[var(--accent-volt-text)] font-semibold" : "text-[var(--text-secondary)]"
                  )}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate max-w-full px-1">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
