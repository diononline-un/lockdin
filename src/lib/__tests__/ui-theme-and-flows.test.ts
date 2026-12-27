import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeRulesHashClient } from "@/components/contract-hash-client";
import { getSafeNextPath } from "@/components/safe-redirect";
import { SPORT_CATEGORY_IDS, SportIcon } from "@/components/SportIcon";
import { computeRulesHash } from "@/lib/engine/contract";
import { de } from "@/lib/i18n/de";
import { en } from "@/lib/i18n/en";
import {
  ALL_WORKOUT_CATEGORIES,
  APPROVED_PAID_CTA_LABELS,
  PACT_PRESETS,
  WORKOUT_CATEGORIES,
  isApprovedPaidCtaLabel,
  normalizeInviteCode,
} from "@/lib/presets";

const REPO_ROOT = process.cwd();

function readWorkspaceFile(relPath: string): string {
  return readFileSync(path.resolve(REPO_ROOT, relPath), "utf8");
}

function collectLeafEntries(
  obj: unknown,
  prefix = ""
): Array<[string, unknown]> {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    return [[prefix, obj]];
  }
  const entries: Array<[string, unknown]> = [];
  for (const [k, v] of Object.entries(obj)) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    entries.push(...collectLeafEntries(v, nextKey));
  }
  return entries;
}

function extractCssBlock(css: string, selectorHeader: string): string {
  const idx = css.indexOf(selectorHeader);
  if (idx === -1) return "";
  const openBrace = css.indexOf("{", idx);
  if (openBrace === -1) return "";
  let depth = 0;
  for (let i = openBrace; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) {
        return css.slice(openBrace + 1, i);
      }
    }
  }
  return "";
}

describe("1. i18n copy & legal CTA invariants [SPEC § 3.3 / § 3.4 / M1]", () => {
  it("maintains 100% leaf key parity and non-empty strings across en and de", () => {
    const enLeaves = collectLeafEntries(en);
    const deLeaves = collectLeafEntries(de);

    const enKeys = enLeaves.map(([k]) => k).sort();
    const deKeys = deLeaves.map(([k]) => k).sort();
    expect(deKeys).toEqual(enKeys);

    for (const [key, val] of enLeaves) {
      expect(typeof val, `en.${key} must be string`).toBe("string");
      expect((val as string).trim().length, `en.${key} must be non-empty`).toBeGreaterThan(0);
    }
    for (const [key, val] of deLeaves) {
      expect(typeof val, `de.${key} must be string`).toBe("string");
      expect((val as string).trim().length, `de.${key} must be non-empty`).toBeGreaterThan(0);
    }
  });

  it("contains zero leaked internal env flags or AI buzzwords in consumer i18n & preset copy", () => {
    const forbiddenTerms = [
      "ENABLE_LIM_P2P_POTS",
      "ENABLE_PUBLIC_SHAME_PHOTOS",
      "telemetry",
      "battle-tested",
      "canonical sha-256",
    ];

    const enLeaves = collectLeafEntries(en);
    const deLeaves = collectLeafEntries(de);
    const presetStrings: Array<[string, string]> = [];
    for (const preset of PACT_PRESETS) {
      presetStrings.push(
        [`preset.${preset.id}.label.en`, preset.label.en],
        [`preset.${preset.id}.label.de`, preset.label.de],
        [`preset.${preset.id}.tagline.en`, preset.tagline.en],
        [`preset.${preset.id}.tagline.de`, preset.tagline.de],
        [`preset.${preset.id}.description.en`, preset.description.en],
        [`preset.${preset.id}.description.de`, preset.description.de]
      );
    }
    for (const cat of WORKOUT_CATEGORIES) {
      presetStrings.push(
        [`category.${cat.id}.label.en`, cat.label.en],
        [`category.${cat.id}.label.de`, cat.label.de],
        [`category.${cat.id}.ruleHint.en`, cat.ruleHint.en],
        [`category.${cat.id}.ruleHint.de`, cat.ruleHint.de]
      );
      if (cat.proofHint) {
        presetStrings.push(
          [`category.${cat.id}.proofHint.en`, cat.proofHint.en],
          [`category.${cat.id}.proofHint.de`, cat.proofHint.de]
        );
      }
    }

    const allTexts: Array<[string, string]> = [
      ...enLeaves.map(([k, v]): [string, string] => [`en.${k}`, String(v)]),
      ...deLeaves.map(([k, v]): [string, string] => [`de.${k}`, String(v)]),
      ...presetStrings,
    ];

    for (const [pathKey, text] of allTexts) {
      const lower = text.toLowerCase();
      for (const term of forbiddenTerms) {
        expect(
          lower.includes(term.toLowerCase()),
          `Forbidden term "${term}" leaked in ${pathKey}: "${text}"`
        ).toBe(false);
      }
    }
  });

  it("locks all paid checkout CTA labels strictly to APPROVED_PAID_CTA_LABELS (§ 312j Abs. 3 BGB)", () => {
    const paidCtas = [
      en.newPact.submitPaidBtn,
      en.joinPact.joinPaidBtn,
      en.settings.orderPaidBtn,
      de.newPact.submitPaidBtn,
      de.joinPact.joinPaidBtn,
      de.settings.orderPaidBtn,
    ];

    for (const label of paidCtas) {
      expect(
        (APPROVED_PAID_CTA_LABELS as readonly string[]).includes(label),
        `Paid CTA "${label}" must strictly belong to APPROVED_PAID_CTA_LABELS`
      ).toBe(true);
      expect(isApprovedPaidCtaLabel(label)).toBe(true);
    }
  });

  it("preserves § 312k cancel footer strings, UWG DEMO badge strings, and § 356 Abs. 4 /cancel invariants", () => {
    expect(en.footer.cancelContracts).toBe("Cancel contracts here");
    expect(en.nav.cancelContracts).toBe("Cancel contracts here");
    expect(de.footer.cancelContracts).toBe("Verträge hier kündigen");
    expect(de.nav.cancelContracts).toBe("Verträge hier kündigen");

    expect(en.common.demoDataBadge).toContain("DEMO");
    expect(de.common.demoDataBadge).toContain("DEMO");
    expect(en.landing.demoNotice.trim().length).toBeGreaterThan(0);
    expect(de.landing.demoNotice.trim().length).toBeGreaterThan(0);

    const legalFooterSrc = readWorkspaceFile("src/components/LegalFooter.tsx");
    expect(legalFooterSrc).toContain('href="/cancel"');
    expect(legalFooterSrc).toContain("t.footer.cancelContracts");

    const widerrufSrc = readWorkspaceFile("src/app/widerruf/page.tsx");
    expect(widerrufSrc).toContain("§ 356 Abs. 4");
    expect(widerrufSrc).toContain("Muster-Widerrufsformular");
  });
});

describe("2. Sport iconography coverage [SPEC § 2.1 / SportIcon.tsx]", () => {
  it("covers all 10 WORKOUT_CATEGORIES IDs in SPORT_CATEGORY_IDS", () => {
    const expectedIds = [
      "gym",
      "cardio",
      "pilates",
      "yoga",
      "hike",
      "climb",
      "racket",
      "swim",
      "dance",
      "home",
    ];

    expect(WORKOUT_CATEGORIES).toHaveLength(10);
    expect(ALL_WORKOUT_CATEGORIES).toHaveLength(10);
    expect(SPORT_CATEGORY_IDS).toHaveLength(10);

    const workoutCategoryIds = WORKOUT_CATEGORIES.map((c) => c.id);
    expect(new Set(workoutCategoryIds)).toEqual(new Set(expectedIds));
    expect(new Set(ALL_WORKOUT_CATEGORIES)).toEqual(new Set(expectedIds));
    expect(new Set(SPORT_CATEGORY_IDS)).toEqual(new Set(expectedIds));
  });

  it("renders valid SVG markup via SportIcon for every WorkoutCategory", () => {
    for (const cat of WORKOUT_CATEGORIES) {
      const html = renderToStaticMarkup(React.createElement(SportIcon, { category: cat.id }));
      expect(html, `SportIcon(${cat.id}) should render an <svg>`).toContain("<svg");
      expect(html, `SportIcon(${cat.id}) should include aria-hidden`).toContain('aria-hidden="true"');
    }
  });
});

describe("3. Onboarding & redirect security [SPEC § 2.2 / § 3.2]", () => {
  it("preserves safe relative paths with query params and hashes", () => {
    expect(getSafeNextPath("/pacts/new?preset=sprint_90")).toBe("/pacts/new?preset=sprint_90");
    expect(getSafeNextPath("/join/ABCD-1234")).toBe("/join/ABCD-1234");
    expect(getSafeNextPath("/pacts/abc-123?checkin=1#matrix")).toBe(
      "/pacts/abc-123?checkin=1#matrix"
    );
    expect(getSafeNextPath("  /dashboard  ")).toBe("/dashboard");
  });

  it("rejects protocol-relative, external URLs, backslashes, scripts, and control characters", () => {
    const unsafeInputs = [
      null,
      undefined,
      "",
      "   ",
      "//evil.com",
      "//evil.com/pacts/new",
      "/\\evil.com",
      "https://evil.com",
      "http://evil.com/dashboard",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/pacts/new\\@evil.com",
      "/dashboard\nLocation: https://evil.com",
      "/dashboard\u0000",
      "dashboard",
    ];

    for (const input of unsafeInputs) {
      expect(getSafeNextPath(input, "/dashboard"), `Input "${String(input)}" must fallback`).toBe(
        "/dashboard"
      );
    }
  });

  it("preserves valid ?preset= redirect in /pacts/new and ?next= forwarding across auth flows", () => {
    const newPactPageSrc = readWorkspaceFile("src/app/pacts/new/page.tsx");
    expect(newPactPageSrc).toContain("presetIdSchema.safeParse");
    expect(newPactPageSrc).toContain("/pacts/new?preset=");
    expect(newPactPageSrc).toContain("/login?next=${encodeURIComponent(nextPath)}");

    const loginSrc = readWorkspaceFile("src/components/LoginClient.tsx");
    const registerSrc = readWorkspaceFile("src/components/RegisterClient.tsx");
    const forgotSrc = readWorkspaceFile("src/components/ForgotPasswordClient.tsx");

    const forgotCodeWithoutComments = forgotSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

    expect(loginSrc).toContain("getSafeNextPath");
    expect(loginSrc).toContain("/forgot-password${nextQuery}");
    expect(loginSrc).toContain("/register${nextQuery}");
    expect(registerSrc).toContain("getSafeNextPath");
    expect(forgotSrc).toContain("getSafeNextPath");
    expect(forgotSrc).toContain("/login?next=${encodeURIComponent(safeNext)}");
    expect(forgotCodeWithoutComments).not.toContain("devCode");
  });
});

describe("4. Dual-theme token completeness [SPEC § 2.1 / § 3.3]", () => {
  const REQUIRED_TOKENS = [
    "--bg-canvas",
    "--bg-panel",
    "--bg-elevated",
    "--bg-input",
    "--text-primary",
    "--text-secondary",
    "--accent-volt",
    "--accent-volt-ink",
    "--accent-volt-text",
    "--accent-orange",
    "--plate-empty",
    "--plate-pause",
  ];

  it("defines both dark and light theme blocks in globals.css with all required semantic tokens", () => {
    const css = readWorkspaceFile("src/app/globals.css");
    const darkBlock = extractCssBlock(css, '[data-theme="dark"]');
    const lightBlock = extractCssBlock(css, '[data-theme="light"]');

    expect(darkBlock.length).toBeGreaterThan(0);
    expect(lightBlock.length).toBeGreaterThan(0);

    expect(darkBlock).toContain("color-scheme: dark");
    expect(lightBlock).toContain("color-scheme: light");

    for (const token of REQUIRED_TOKENS) {
      expect(darkBlock, `Dark theme block missing ${token}`).toContain(`${token}:`);
      expect(lightBlock, `Light theme block missing ${token}`).toContain(`${token}:`);
    }

    // Light mode text accent must use a high-contrast dark lime instead of neon volt (#c8ff00)
    const lightVoltTextMatch = lightBlock.match(/--accent-volt-text:\s*([^;]+);/);
    expect(lightVoltTextMatch?.[1]?.trim().toLowerCase()).not.toBe("#c8ff00");
  });

  it("wires no-FOUC lockdin_theme init script and ThemeProvider in layout.tsx", () => {
    const layoutSrc = readWorkspaceFile("src/app/layout.tsx");
    expect(layoutSrc).toContain("lockdin_theme");
    expect(layoutSrc).toContain("dataset.theme");
    expect(layoutSrc).toContain("colorScheme");
    expect(layoutSrc).toContain("suppressHydrationWarning");
    expect(layoutSrc).toContain("ThemeProvider");
    expect(layoutSrc).toContain('prefers-color-scheme: light');
    expect(layoutSrc).toContain('prefers-color-scheme: dark');

    const providerSrc = readWorkspaceFile("src/components/ThemeProvider.tsx");
    expect(providerSrc).toContain("export function ThemeProvider");
    expect(providerSrc).toContain("export function useTheme");
    expect(providerSrc).toContain('"lockdin_theme"');

    const appShellSrc = readWorkspaceFile("src/components/AppShell.tsx");
    expect(appShellSrc).toContain("useTheme");
    const stripeCardSrc = readWorkspaceFile("src/components/StripeCardElement.tsx");
    expect(stripeCardSrc).toContain("useTheme");
  });
});

function parseCssColor(value: string): [number, number, number, number] {
  const trimmed = value.trim().toLowerCase();
  const hexMatch = trimmed.match(/^#([0-9a-f]{6})$/);
  if (hexMatch) {
    const hex = hexMatch[1];
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      1,
    ];
  }
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/
  );
  if (rgbaMatch) {
    return [
      Number(rgbaMatch[1]),
      Number(rgbaMatch[2]),
      Number(rgbaMatch[3]),
      rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]),
    ];
  }
  throw new Error(`Unsupported CSS color format: ${value}`);
}

function compositeOver(
  fg: [number, number, number, number],
  bg: [number, number, number, number]
): [number, number, number, number] {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ];
}

function relativeLuminance([r, g, b]: [number, number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(
  fg: [number, number, number, number],
  bg: [number, number, number, number]
): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssToken(block: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp(`${escaped}:\\s*([^;]+);`));
  expect(match?.[1], `Token ${token} missing`).toBeTruthy();
  return match![1].trim();
}

describe("5. Gate 2 regression invariants [invite %-safety, hash parity, WCAG AA light contrast]", () => {
  it("normalizes invite codes safely including malformed %-sequences", () => {
    expect(normalizeInviteCode("k7m9-p2xq")).toBe("K7M9P2XQ");
    expect(normalizeInviteCode(" a b c d - 1 2 3 4 ")).toBe("ABCD1234");
    expect(normalizeInviteCode("100%25")).toBe("100%");
    expect(normalizeInviteCode("100%")).toBe("100%");
    expect(normalizeInviteCode("foo%bar")).toBe("FOO%BAR");

    const joinPageSrc = readWorkspaceFile("src/app/join/[code]/page.tsx");
    const joinOgSrc = readWorkspaceFile("src/app/join/[code]/opengraph-image.tsx");
    const joinApiSrc = readWorkspaceFile("src/app/api/join/[code]/route.ts");

    for (const [label, src] of [
      ["src/app/join/[code]/page.tsx", joinPageSrc],
      ["src/app/join/[code]/opengraph-image.tsx", joinOgSrc],
      ["src/app/api/join/[code]/route.ts", joinApiSrc],
    ] as const) {
      expect(src, `${label} must use normalizeInviteCode`).toContain("normalizeInviteCode");
      expect(src, `${label} must not call raw decodeURIComponent`).not.toContain(
        "decodeURIComponent("
      );
    }
  });

  it("matches client SHA-256 computeRulesHashClient with server computeRulesHash across presets", async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = { crypto: globalThis.crypto };

    try {
      for (const preset of PACT_PRESETS) {
        const input = {
          title: `  ${preset.label.en} Crew  `,
          stakeMode: "ez_mode" as const,
          payoutRule: preset.defaults.payoutRule,
          durationWeeks: preset.defaults.durationWeeks,
          workoutsPerWeek: preset.defaults.workoutsPerWeek,
          penaltyCents: preset.defaults.penaltyCents,
          currency: "eur",
          startDate: "2026-12-28",
          rulesJson: {
            ...preset.defaults.rules,
            allowedSources: [...preset.defaults.rules.allowedSources].reverse(),
            allowedCategories: preset.defaults.rules.allowedCategories
              ? [...preset.defaults.rules.allowedCategories].reverse()
              : undefined,
          },
        };

        const clientHash = await computeRulesHashClient(input);
        const serverHash = computeRulesHash(input);
        expect(clientHash).toMatch(/^[0-9a-f]{64}$/);
        expect(clientHash).toBe(serverHash);
      }
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it("achieves WCAG AA (>= 4.5:1) contrast for light-mode semantic text tokens", () => {
    const css = readWorkspaceFile("src/app/globals.css");
    const lightBlock = extractCssBlock(css, '[data-theme="light"]');

    const canvas = parseCssColor(extractCssToken(lightBlock, "--bg-canvas"));
    const panel = parseCssColor(extractCssToken(lightBlock, "--bg-panel"));
    const elevated = parseCssColor(extractCssToken(lightBlock, "--bg-elevated"));

    const accentOrange = parseCssColor(extractCssToken(lightBlock, "--accent-orange"));
    const textMuted = parseCssColor(extractCssToken(lightBlock, "--text-muted"));
    const accentVoltText = parseCssColor(extractCssToken(lightBlock, "--accent-volt-text"));
    const orangeSoftOnCanvas = compositeOver(
      parseCssColor(extractCssToken(lightBlock, "--accent-orange-soft")),
      canvas
    );

    const surfacePairs: Array<[string, [number, number, number, number]]> = [
      ["--bg-canvas", canvas],
      ["--bg-panel", panel],
      ["--bg-elevated", elevated],
    ];
    const fgTokens: Array<[string, [number, number, number, number]]> = [
      ["--accent-orange", accentOrange],
      ["--text-muted", textMuted],
      ["--accent-volt-text", accentVoltText],
    ];

    for (const [fgName, fgColor] of fgTokens) {
      for (const [bgName, bgColor] of surfacePairs) {
        const ratio = contrastRatio(fgColor, bgColor);
        expect(
          ratio,
          `Light mode ${fgName} on ${bgName} contrast ${ratio.toFixed(2)}:1 must be >= 4.5:1`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    const orangeOnSoftRatio = contrastRatio(accentOrange, orangeSoftOnCanvas);
    expect(
      orangeOnSoftRatio,
      `Light mode --accent-orange on --accent-orange-soft/canvas contrast ${orangeOnSoftRatio.toFixed(2)}:1 must be >= 4.5:1`
    ).toBeGreaterThanOrEqual(4.5);
  });
});
