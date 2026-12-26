import type { Pact, PactMember, PactRules } from "../../db/schema";
import { sha256Hex } from "../crypto";

export interface PactContractInput {
  title: string;
  stakeMode: Pact["stakeMode"];
  payoutRule: Pact["payoutRule"];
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
 * Computes an immutable SHA-256 hash over canonical alphabetical contract JSON,
 * with `allowedSources` and `allowedCategories` sorted deterministically.
 */
export function computeRulesHash(pact: PactContractInput): string {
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

  return sha256Hex(JSON.stringify(canonicalizeValue(payload)));
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function getTodayDateInTimezone(timezone = "UTC", now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Enforces that a pact cannot be created with a backdated `startDate` ([K-01]).
 */
export function assertValidStartDate(
  startDate: string,
  timezone = "UTC",
  now = new Date()
): { ok: true } | { ok: false; code: "INVALID_START_DATE" | "PAST_START_DATE"; error: string } {
  const trimmed = startDate.trim();
  if (!isValidIsoDate(trimmed)) {
    return {
      ok: false,
      code: "INVALID_START_DATE",
      error: "startDate must be a valid calendar date in YYYY-MM-DD format.",
    };
  }

  const today = getTodayDateInTimezone(timezone, now);
  if (trimmed < today) {
    return {
      ok: false,
      code: "PAST_START_DATE",
      error: `startDate cannot be in the past (earliest allowed: ${today}).`,
    };
  }

  return { ok: true };
}

export interface PactStartBlocker {
  code:
    | "MIN_MEMBERS_NOT_MET"
    | "MEMBER_SIGNATURE_PENDING"
    | "RULES_HASH_MISMATCH"
    | "LIM_PAYMENT_NOT_READY"
    | "DAY1_MIRROR_PENDING";
  userId?: string;
  message: string;
}

export interface PactStartReadinessResult {
  ready: boolean;
  eligibleMemberCount: number;
  blockers: PactStartBlocker[];
}

export function checkPactStartReadiness(
  pact: Pick<Pact, "stakeMode" | "rulesHash" | "rulesJson">,
  members: Array<
    Pick<
      PactMember,
      "userId" | "status" | "signedRulesHash" | "signedAt" | "limPaymentReady" | "day1MirrorUploaded"
    >
  >,
  options?: { minMembers?: number }
): PactStartReadinessResult {
  const minMembers = options?.minMembers ?? 2;
  const activeMembers = members.filter((m) => m.status !== "withdrawn");
  const blockers: PactStartBlocker[] = [];

  if (activeMembers.length < minMembers) {
    blockers.push({
      code: "MIN_MEMBERS_NOT_MET",
      message: `At least ${minMembers} active members are required to start the pact.`,
    });
  }

  for (const member of activeMembers) {
    if (!member.signedAt || member.status === "invited") {
      blockers.push({
        code: "MEMBER_SIGNATURE_PENDING",
        userId: member.userId,
        message: "Member has not signed the pact contract yet.",
      });
    } else if (member.signedRulesHash !== pact.rulesHash) {
      blockers.push({
        code: "RULES_HASH_MISMATCH",
        userId: member.userId,
        message: "Member signature does not match the current immutable rulesHash.",
      });
    }

    if (pact.stakeMode === "locked_in_mode" && !member.limPaymentReady) {
      blockers.push({
        code: "LIM_PAYMENT_NOT_READY",
        userId: member.userId,
        message: "Member has not completed card setup for Locked-In Mode billing.",
      });
    }

    if (pact.rulesJson.requireDay1MirrorPhoto && !member.day1MirrorUploaded) {
      blockers.push({
        code: "DAY1_MIRROR_PENDING",
        userId: member.userId,
        message: "Member has not uploaded the required Day-1 mirror checkpoint photo.",
      });
    }
  }

  return {
    ready: blockers.length === 0,
    eligibleMemberCount: activeMembers.length,
    blockers,
  };
}
