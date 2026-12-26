"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { LocaleCode } from "@/db/schema";
import { en, type Dictionary } from "./en";
import { de } from "./de";

export type { LocaleCode, Dictionary };

export const dictionaries: Record<LocaleCode, Dictionary> = { en, de };

export function getDictionary(locale: LocaleCode): Dictionary {
  return locale === "de" ? de : en;
}

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  t: Dictionary;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  setLocale: () => {},
  t: en,
});

export function I18nProvider({
  initialLocale = "en",
  children,
}: {
  initialLocale?: LocaleCode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<LocaleCode>(initialLocale);

  const setLocale = useCallback(
    (next: LocaleCode) => {
      if (next !== "en" && next !== "de") return;
      setLocaleState(next);
      if (typeof document !== "undefined") {
        const secure =
          typeof window !== "undefined" && window.location.protocol === "https:"
            ? "; Secure"
            : "";
        document.cookie = `lockdin_locale=${next}; path=/; max-age=31536000; SameSite=Lax${secure}`;
        document.documentElement.lang = next;
      }
      fetch("/api/locale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      })
        .catch(() => {
          // Safe during pre-API phases or transient offline states; cookie is already set.
        })
        .finally(() => {
          router.refresh();
        });
    },
    [router]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t: getDictionary(locale) }),
    [locale, setLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
