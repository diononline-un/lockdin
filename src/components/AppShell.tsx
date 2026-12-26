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
  Plus,
  Settings,
  Skull,
  Trophy,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/format";
import { LegalFooter } from "./LegalFooter";

export interface AppShellUser {
  displayName: string;
  avatarInitials?: string;
  email?: string;
}

export function LockdinMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="16" width="20" height="4.5" rx="1.2" fill="#C8FF00" />
      <rect x="2" y="9.75" width="20" height="4.5" rx="1.2" fill="#C8FF00" />
      <rect x="2" y="3.5" width="20" height="4.5" rx="1.2" fill="#F4F6F8" fillOpacity="0.18" />
      <rect x="2" y="3.5" width="12.5" height="4.5" rx="1.2" fill="#C8FF00" />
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
    <div className="min-h-screen flex flex-col bg-[#090A0C] text-[#F4F6F8]">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#090A0C]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-6 min-w-0">
            <Link
              href={user ? "/dashboard" : "/"}
              className="flex items-center gap-2 sm:gap-2.5 shrink-0"
              onClick={() => setMobileMenuOpen(false)}
            >
              <LockdinMark size={22} />
              <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F4F6F8]">
                {t.brand.name}
              </span>
              <span className="hidden lg:inline-block font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded bg-white/5 text-[#98A2B3] border border-white/10">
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
                          ? "bg-white/10 text-[#C8FF00]"
                          : "text-[#98A2B3] hover:text-[#F4F6F8] hover:bg-white/5"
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
              onClick={() => setLocale(locale === "en" ? "de" : "en")}
              className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-mono-num font-semibold text-[#98A2B3] hover:text-[#F4F6F8] bg-white/5 border border-white/10 hover:border-white/20 transition-colors cursor-pointer shrink-0"
              aria-label={t.nav.toggleLanguageAria}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{locale.toUpperCase()}</span>
            </button>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href="/settings"
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#111317] border border-white/10 hover:border-white/20 transition-colors"
                >
                  <span className="w-5 h-5 rounded-full bg-[#C8FF00] text-[#090A0C] font-mono-num text-[10px] font-bold flex items-center justify-center shrink-0">
                    {getInitials(user)}
                  </span>
                  <span className="text-xs font-semibold text-[#F4F6F8] max-w-[120px] truncate">
                    {user.displayName}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="p-2 rounded-lg text-[#98A2B3] hover:text-[#F4F6F8] hover:bg-white/5 border border-transparent hover:border-white/10 transition-colors cursor-pointer disabled:opacity-50"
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
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium text-[#98A2B3] hover:text-[#F4F6F8] transition-colors whitespace-nowrap"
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
              className="md:hidden p-2 rounded-lg text-[#98A2B3] hover:text-[#F4F6F8] bg-white/5 border border-white/10 cursor-pointer"
              aria-label={mobileMenuOpen ? t.nav.closeMenu : t.nav.openMenu}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/10 bg-[#111317] px-4 py-4 flex flex-col gap-2">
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
                        ? "bg-white/10 text-[#C8FF00]"
                        : "text-[#F4F6F8] hover:bg-white/5"
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

            <div className="border-t border-white/[0.08] my-1 pt-2 flex flex-col gap-2">
              {user ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-[#98A2B3] hover:text-[#F4F6F8] hover:bg-white/5 text-left cursor-pointer"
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
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-[#FF5A1F] bg-[#FF5A1F]/10 border border-[#FF5A1F]/35"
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
          className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/10 bg-[#090A0C]/95 backdrop-blur-md"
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
                    active ? "text-[#C8FF00]" : "text-[#98A2B3]"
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
