export function formatMoney(
  cents: number,
  currency = "EUR",
  locale: "en" | "de" = "de"
): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const normalizedCurrency = currency.toUpperCase();
  const amount = safeCents / 100;
  try {
    return new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-GB", {
      style: "currency",
      currency: normalizedCurrency,
      minimumFractionDigits: safeCents % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${normalizedCurrency}`;
  }
}

export function formatShortDate(
  dateInput: string | Date,
  locale: "en" | "de" = "en"
): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return String(dateInput);
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function getMonthLabel(monthNumber: number, locale: "en" | "de" = "en"): string {
  if (monthNumber === 0) return locale === "de" ? "Tag 1" : "Day 1";
  if (monthNumber === 99) return locale === "de" ? "Finale" : "Final";
  return locale === "de" ? `Monat ${monthNumber}` : `Month ${monthNumber}`;
}
