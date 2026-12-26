import { cookies } from "next/headers";
import type { LocaleCode } from "@/db/schema";
import { en, type Dictionary } from "./en";
import { de } from "./de";

/**
 * Reads the persisted `lockdin_locale` cookie in Next.js Server Components.
 * Isolated in `server.ts` so client bundles never import `next/headers`.
 */
export async function getServerLocale(): Promise<LocaleCode> {
  const cookieStore = await cookies();
  const value = cookieStore.get("lockdin_locale")?.value?.toLowerCase();
  return value === "de" ? "de" : "en";
}

export async function getServerI18n(): Promise<{ locale: LocaleCode; t: Dictionary }> {
  const locale = await getServerLocale();
  return {
    locale,
    t: locale === "de" ? de : en,
  };
}
