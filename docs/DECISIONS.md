# LOCKDIN `v1.1.0` — Product, Design & Engineering Decisions

**Release:** `v1.1.0` (GTM UI/UX, Dual-Theme, Onboarding & Flow Overhaul)  
**Target Perspective:** Light "Meathead" End-User — fast, punchy, visual, zero fluff, zero friction, with 100% EU/DE regulatory and financial invariants intact.

---

## 1. Target Audience & Product Direction

- **3-Second Clarity:** First-time visitors and gym crews should immediately see what LOCKDIN does (`Show up. Or pay the pot.`), start a pact, or paste an invite code without reading multi-paragraph prose.
- **Icons & Numbers over Paragraphs:** Replace dense rules explanations and raw uppercase tags with scannable icon + stat chips (`3x/wk · €20/miss · 13W`) and recognizable sport symbols.
- **Zero AI Fluff or Internal Jargon:** Eliminate robotic phrasing (*"telemetry"*, *"battle-tested"*, *"canonical SHA-256 fingerprint"*) and internal environment/OAuth jargon (`[ENABLE_LIM_P2P_POTS=false]`, `OAuth2 activity:read_all`, raw DB enums like `pending_confirmation` / `recruiting`).

---

## 2. R1 — Dual Theme (Dark + Light), Sport Iconography & Copy Overhaul

### 2.1 Dual-Theme Architecture (`Dark` Default + `Light` Mode)
- **CSS Semantic Tokens (`src/app/globals.css`):** Replaced ~999 hardcoded dark hex/rgba classes across the app with CSS custom properties scoped under `:root, [data-theme="dark"]` and `[data-theme="light"]` (`--bg-canvas`, `--bg-panel`, `--bg-elevated`, `--bg-input`, `--border-subtle`, `--border-strong`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent-volt*`, `--accent-orange*`, `--plate-empty`, `--plate-pause`, `--overlay-backdrop`, `--header-bg`).
- **No-FOUC Initialization & Persistence (`src/app/layout.tsx`, `src/components/ThemeProvider.tsx`):**
  - Inline CSP-compatible `<head>` script resolves `localStorage.getItem("lockdin_theme")` -> `lockdin_theme` cookie -> `prefers-color-scheme: light` and sets `document.documentElement.dataset.theme` and `style.colorScheme` before first paint (`suppressHydrationWarning` on `<html>`).
  - `ThemeProvider` exposes `useTheme()` (`{ theme, toggleTheme, setTheme }`), syncing `dataset.theme`, `colorScheme`, `localStorage`, `lockdin_theme` cookie (`SameSite=Lax; max-age=31536000`), and cross-tab `storage` events.
  - `viewport.themeColor` adapts via `prefers-color-scheme` media entries (`#F6F7F9` light, `#090A0C` dark).
- **WCAG AA Contrast Safeguards:**
  - Electric Volt (`#C8FF00`) remains the solid primary CTA fill with `#090A0C` ink (`--accent-volt-ink`) in both themes, while text/icon/active-tab accents use `--accent-volt-text` (`#C8FF00` dark / `#3F6212` light, ≥ 4.5:1 on light surfaces).
  - Light Mode `--accent-orange` (`#9A3412`, ≥ 5.79:1–6.67:1 across light/soft/hover surfaces) and `--text-muted` (`#526071`, ≥ 5.2:1 on `#EEF1F5` and ≥ 6.2:1 on `#FFFFFF`) ensure crisp legibility on panels, danger buttons, cancel links, elevated surfaces, and matrix cells.
  - `LockdinMark` frames the stacked plates inside a dark rounded badge so the brand mark pops on both light and dark headers.
  - `StrengthProgressionChart.tsx` and `StripeCardElement.tsx` read CSS custom properties / `useTheme()` so SVG axes/series and Stripe's embedded CardElement iframe stay contrast-safe in both themes.

### 2.2 Sport & Action Iconography (`src/components/SportIcon.tsx`)
- Added a shared, tree-shakeable `SportIcon` component (zero new npm dependencies, built on `lucide-react` + crisp `24x24` inline SVGs) covering all 10 `WorkoutCategory` values (`gym`, `cardio`, `pilates`, `yoga`, `hike`, `climb`, `racket`, `swim`, `dance`, `home`).
- Applied consistently across the Landing sport grid, `NewPactClient`, `PactContractCard`, `CheckInModal` tiles, and `WarRoomClient` workout feed, plus Lucide icons on all 7 War Room tabs.

### 2.3 EN / DE Copy Overhaul (`src/lib/i18n/{en,de}.ts`, `src/lib/presets.ts`)
- Condensed marketing, auth, builder, War Room, rankings, and settings strings to concise consumer copy with 100% `Dictionary` key parity enforced by TypeScript.
- Kept `src/lib/presets.ts` rule behavior and numeric defaults untouched; tightened only consumer-facing descriptions/taglines.

---

## 3. R2 — Revised Intro/Onboarding, Auth & Pact/Rules Flows

- **Intro / Landing (`src/components/LandingView.tsx`):**
  - Above-the-fold hero with 4–6 word headline, direct `Start a Pact` CTA (routing logged-out visitors via `/register?next=/pacts/new`), and inline **Quick Join Code** pill (`ABCD-1234` -> `/join/ABCD-1234`).
  - Compact 3-step visual strip, cleaner `DEMO`-badged 52-week preview matrix (starting on a `hit` cell with volt ring contrast), quick-start preset cards preserving `?preset=` through registration, 10-sport `SportIcon` grid, and a clean 2-card mode comparison (`Self-Hosted / EZ-Mode` vs `Hosted Season Pass`).
- **Streamlined Auth & `?next=` Continuity (`LoginClient.tsx`, `RegisterClient.tsx`, `ForgotPasswordClient.tsx`, `src/app/pacts/new/page.tsx`):**
  - Reduced Register primary form to 3 fields (`Display Name`, `Email`, `Password`) + 2 mandatory legal checkboxes (`18+`, `AGB & Datenschutz`).
  - Auto-detects browser timezone silently behind a compact `Change` chip; hides `referralCode` behind a toggle unless `?ref=` is present in the URL.
  - Preserves encoded `?next=` and `?preset=` params across `/pacts/new` -> `/login` <-> `/register` <-> `/forgot-password` via `getSafeNextPath`.
- **Dashboard Onboarding & `0.5`-Credit Fix (`DashboardClient.tsx`, `src/app/dashboard/page.tsx`):**
  - Empty dashboard (`pacts.length === 0`) shows a 2-minute Quick Start panel with 1-tap preset launch cards and an inline invite code box; archived-only users get a clear active-empty state CTA.
  - Fixed `Math.floor(weekUnits / 2)` truncation in `src/app/dashboard/page.tsx` to `Number((weekUnits / 2).toFixed(1))` with clean decimal formatting so `0.5`-credit sessions display accurately.
- **Pact Builder Progressive Disclosure (`NewPactClient.tsx`, `PactContractCard.tsx`):**
  - Default Quick Setup presents 4 focused blocks (Preset, Name & Start + bounded weekly target, Stakes, Allowed Sports icon grid) while collapsing secondary knobs into an `"Advanced Rules & Recovery"` accordion (auto-expanded only for `custom`).
  - Quick Setup weekly target stays strictly clamped within `[minWorkouts, maxWorkouts]` (and synced with `workoutsPerWeek`) to prevent `TARGET_OUT_OF_RANGE` rejections.
  - Discreet single-line LIM notice when `limP2pEnabled === false` instead of a disabled regulatory warning box.
- **3-Tap Check-In (`CheckInModal.tsx`):**
  - Replaced `<select>` with tappable `SportIcon` tiles (filtered to `allowedCategories`), added quick duration pills (`25m`, `45m`, `60m`, `90m`) with live `1.0` / `0.5` credit indicator, smart auto-title, optional collapsed note, clean state reset on close, and safe guard for API-only pacts.

---

## 4. Preserved Regulatory, Security & Financial Invariants

1. **§ 312j Abs. 3 & 4 BGB:** `APPROVED_PAID_CTA_LABELS` (`"Order with obligation to pay"`, `"Zahlungspflichtig bestellen"`, `"Zahlungspflichtig abschließen"`) remain exact on paid Season Pass and LIM order CTAs with order summaries directly above.
2. **§ 312k BGB:** `LegalFooter` with `"Verträge hier kündigen"` / `"Cancel contracts here"` linking to `/cancel` renders on every page (including `/login`, `/register`, `/forgot-password`, and all legal routes).
3. **§ 356 Abs. 4 BGB:** `/widerruf` retains exact statutory `§ 356 Abs. 4` classification, `Muster-Widerrufsformular`, and explicit disavowal of `§ 356 Abs. 5` (no legal text altered).
4. **Art. 9 GDPR:** `flex` and `sick_credit` entries remain indistinguishable (`PAUSE / FLEX`) to peers; private decline reasons remain restricted.
5. **UWG & Art. 17 GDPR:** Landing demo retains `DEMO` disclosure badges; referral rules retain `Ad` / `Anzeige` disclosure; account deletion remains €0 (`confirm: "DELETE"`).
6. **Backend & Engine Stability:** Numeric preset defaults (`src/lib/presets.ts`), evaluator/payout/LIM billing engines, CSRF middleware, and all 54 API route contracts remain unchanged.

---

## 5. R3 — Multi-Perspective Team & GTM Critic Loop

1. **Disjoint Parallel Execution:**
   - **Milestone 1:** Owner A (Theme tokens, `ThemeProvider`, `AppShell`, `LegalFooter`, `LegalPageFrame`, legal routes) + Owner B (`SportIcon`, `en.ts`/`de.ts` copy, `presets.ts` wording).
   - **Milestone 2:** Owner C (Landing, Auth `?next=`/`?preset=` continuity, Dashboard Quick Start & fractional credit fix) + Owner D (Pact Builder progressive disclosure, `PactContractCard`, `JoinPact`, `CheckInModal`, War Room, Settings, Rankings, `StripeCardElement` theme sync).
2. **Independent Critic Audit (1–5 GTM Rubric, Pass = ≥ 4.0 avg & all criteria ≥ 4):**
   - **Pass 1 (`4.00 / 5` — `NEEDS_IMPROVEMENT`, C2 = `3 < 4`):** Flagged `layout.tsx` metadata `"telemetry"` prose, raw DB enums (`recruiting`, `pending_confirmation`, `LOCKED_IN`, `NONE`, invoice snake_case), `OAuth2 activity:read_all` jargon, ~20 hardcoded JSX strings bypassing i18n, Light Mode contrast gaps (`--text-muted`, volt intensity bars, demo matrix plates), missing War Room tab icons, archived-only Dashboard copy mismatch, and mobile/modal edge cases.
   - **Targeted Remediation:** All P0 and P1 items resolved across Owners A–D, plus `src/lib/__tests__/ui-theme-and-flows.test.ts` added to guard theme tokens, i18n parity, `SportIcon` coverage, `getSafeNextPath`, and statutory markers.
   - **Pass 2 (`4.86 / 5` — `GTM_READY`):** `C1: 5`, `C2: 4`, `C3: 5`, `C4: 5`, `C5: 5`, `C6: 5`, `C7: 5` (every criterion ≥ 4).

---

## 6. Verification & Lint Transparency

- **Executed Repo-Native Checks:**
  - `pnpm typecheck` (`tsc --noEmit`): passes cleanly (0 errors).
  - `pnpm test` (`vitest run`): 5 test files, **72/72 tests passing** (61 existing security/financial/contract/referral tests + 11 UI/theme/flow/compliance invariant tests in `src/lib/__tests__/ui-theme-and-flows.test.ts`).
  - `pnpm build` (`next build` with CI env): compiles 26 routes cleanly, including Next.js built-in type/lint validation phase.
  - Runtime HTTP smoke checks against production server across public, auth, and legal routes verifying Light/Dark theme bootstrap, `data-theme`, `SportIcon`, and § 312k / § 356 Abs. 4 markers.
- **Pre-Existing `pnpm lint` Status (No External Installs):**
  - `package.json` defines `"lint": "next lint"`, but `eslint` / `eslint-config-next` and an ESLint config file are absent from the repository and `pnpm-lock.yaml` (and `.github/workflows/ci.yml` runs `pnpm typecheck`, `pnpm test`, `pnpm build` without `pnpm lint`).
  - Per the repository-only verification constraint, no external `eslint` packages were installed and `pnpm-lock.yaml` was not modified; Next.js build-time validation + strict `tsc --noEmit` were used instead.
- **Live Postgres E2E (`scripts/e2e-live.ts`):** Not executed automatically where no local Postgres 16 daemon is running on `127.0.0.1:5432` (requires `docker compose up -d postgres && pnpm db:push`).

---

## 7. GitHub Workflow

- **Tracked Issues:** GitHub Issues `#1`–`#4` on `diononline-un/lockdin` covering Milestone 1 (Theme & Iconography/Copy), Milestone 2 (Onboarding/Auth/Pact Builder Flows), Milestone 3 (Tests, `docs/DECISIONS.md`, Critic Pass), and `v1.1.0` Release.
- **Commits & Release:** Conventional Commits merged on `main` referencing `#1`–`#4`, version bumped `1.0.0` -> `1.1.0` in `package.json`, and published as GitHub Release `v1.1.0`.
