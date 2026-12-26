"use client";

import type { PactRules, PayoutRule, StakeMode } from "@/db/schema";

export interface ClientContractPayload {
  title: string;
  stakeMode: StakeMode;
  payoutRule: PayoutRule;
  durationWeeks: number;
  workoutsPerWeek: number;
  penaltyCents: number;
  currency: string;
  startDate: string;
  rulesJson: PactRules;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = record[key];
      if (entry !== undefined) {
        out[key] = canonicalizeValue(entry);
      }
    }
    return out;
  }
  return value;
}

/**
 * Computes the identical canonical SHA-256 rulesHash in the browser using Web Crypto
 * (`crypto.subtle`) so client previews match `src/lib/engine/contract.ts` without importing `node:crypto`.
 */
export async function computeRulesHashClient(pact: ClientContractPayload): Promise<string> {
  const normalizedRules: PactRules = {
    ...pact.rulesJson,
    allowedSources: [...pact.rulesJson.allowedSources].sort(),
    ...(pact.rulesJson.allowedCategories
      ? { allowedCategories: [...pact.rulesJson.allowedCategories].sort() }
      : {}),
  };

  const payload = {
    currency: pact.currency.toUpperCase(),
    durationWeeks: pact.durationWeeks,
    payoutRule: pact.payoutRule,
    penaltyCents: pact.penaltyCents,
    rulesJson: normalizedRules,
    stakeMode: pact.stakeMode,
    startDate: pact.startDate,
    title: pact.title.trim(),
    workoutsPerWeek: pact.workoutsPerWeek,
  };

  const canonical = JSON.stringify(canonicalizeValue(payload));
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return "pending-webcrypto";
  }

  const encoded = new TextEncoder().encode(canonical);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
