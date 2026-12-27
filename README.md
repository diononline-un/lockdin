# LOCKDIN

**Show up. Or pay the pot.**

MIT-licensed, production-hardened workout accountability pact platform. Single codebase supporting **Self-Hosted (`APP_MODE=selfhosted`)** and **Hosted SaaS (`APP_MODE=hosted`)** deployments, built with Next.js 15 (App Router, TypeScript strict), PostgreSQL 16 + Drizzle ORM, and Tailwind CSS v4.

---

## Core Capabilities

- **52-Week Stacked-Plate Matrix & War Room:** Side-by-side weekly telemetry per crew member, live realized pot counter, activity log, and 4-week Monthly Recap card with 1-click copy and WhatsApp sharing.
- **Immutable Pact Contract (`SHA-256 rulesHash`) & 5 Presets:** `LOCKDIN FR`, `STANDARD PACT`, `CREW POT`, `90-DAY SPRINT`, and `CUSTOM`. Supports individual leveling (per-member weekly targets within `min..max`; higher target wins tie-breakers), FIFO Make-Up Bank (expiring cleanly at pact end), pro-rata sick days + health-streak bonus, vacation freezes, 66% crew-voted `medical_hold`, and Art.-9-safe neutral `PAUSE / FLEX` recovery.
- **10 Configurable Sport Categories & 0.5 / 1.0 Credit Rules:** `gym`, `cardio`, `pilates`, `yoga`, `hike` (≥120m = 1.0 / ≥60m = 0.5; AllTrails has no public API → route screenshot/summit photo or Strava sync), `climb`, `racket`, `swim`, `dance`, `home` (0.5 credit). ±30 min cross-source deduplication and +12h Late-Grace-Proof window.
- **5 Proof & Integration Channels:** Live camera photo (EXIF-stripped via `sharp` with `40_000_000` pixel limit and `photo_sha256` duplicate lock), Hevy Pro API & server-verified Webhook (with SVG tonnage progression chart), Strava OAuth2 Bridge, Apple Health iOS Shortcuts Webhook (20/h rate limit), and Manual Check-In.
- **Private Mirror Time Capsule:** `day_1`, `M1–M12`, `day_end` with Side-by-Side & Curtain-Slider comparison, stored strictly outside `public/` and served only via authenticated `/api/media/...` with hardened `nosniff` + `CSP: default-src 'none'`.
- **Two Stake Modes + Hosted Monetization:**
  - **EZ-Mode (Free in Self-Hosted & Hosted):** Minimal debt-simplification transfers, 1-click `PayPal.me` links, 2-step recipient confirmation reducing open balances.
  - **Hosted Season Pass (MoR via Paddle or Stripe Managed — never Lemon Squeezy):** Solo €19/yr gross incl. VAT, Group €39/yr gross incl. VAT (covers up to 8 unique guest users transactionally).
  - **Solo Commitment Cashback Pass (Gated):** Behind default-OFF flag `ENABLE_COMMITMENT_CASHBACK_PASS=false` (`IRON €100` / `TITANIUM €200` / `OBSIDIAN €300` gross incl. VAT; configurable fixed annual service fee via `COMMITMENT_PASS_SERVICE_FEE_CENTS`, default `1900` = €19, clamped `1000..3900`). Conditional performance rebate refunded strictly to the same customer across 13× 4-week blocks (= 52 weeks) with min. 3×/week real proof (no manual check-ins, 0 freezes, 0 sick credits).
  - **Locked-In-Mode (LIM) & Regulated EU Escrow Adapter:** Behind default-OFF feature gate `ENABLE_LIM_P2P_POTS=false` until BaFin/ZAG payment-institution/escrow clearance is obtained. Supports segregated EU escrow wallets via **Mangopay**, **Lemonway**, or **Stripe Connect** (`ESCROW_PROVIDER`), enforcing strict realized-pot double-entry payouts, server-side 10% service fee, monthly penalty cap, and 7–14 day grace period with reminder emails.
  - **50% Net Creator Referral Program:** 50% of true net after VAT & MoR fee on Season Passes (and strictly on the fixed net service-fee portion of Commitment Passes; 0% on cashback principal and penalty pots), 30-day hold, automatic refund/dispute clawback, anti-self-referral checks, and § 5a Abs. 4 UWG disclosure guidance.
- **EU/DE Legal & GDPR By Design:** Bilingual EN/DE everywhere, § 312j Abs. 3 & 4 BGB order summaries & unambiguous paid CTAs, § 356 Abs. 4 BGB Muster-Widerrufsbelehrung + Formular, § 312f Abs. 2 BGB durable-medium email confirmations, § 312k BGB two-step cancellation flow (`/cancel`), § 5 DDG Impressum + DSA contact, 100% free GDPR Art. 17 deletion, Art. 20 JSON export, Art. 9 peer masking, unanimous Team Leaderboard opt-in, and stats-only default Wall of Shame (`ENABLE_PUBLIC_SHAME_PHOTOS=false`) with instant auto-hide on first report.

---

## Quick Start (Self-Hosted with Docker Compose)

```bash
cp .env.example .env
# Generate strong secrets (required in production — fail-fast enforced!)
openssl rand -hex 32   # -> ENCRYPTION_KEY
openssl rand -hex 24   # -> CRON_SECRET
# Fill POSTGRES_PASSWORD and LEGAL_* operator details in .env
docker compose up -d --build
```

Reverse proxy example with hardened IP-header stripping is provided in [`Caddyfile.example`](./Caddyfile.example).

---

## Local Development & Verification

```bash
pnpm install
cp .env.example .env
pnpm db:push
pnpm dev
```

### Verification Commands

```bash
pnpm typecheck                  # TypeScript strict check
pnpm test                       # Vitest unit & security-invariant suite
pnpm build                      # Next.js 15 standalone production build
npx tsx scripts/e2e-live.ts     # Live E2E against PostgreSQL 16 + production server
```

---

## Regulatory Feature Gates (Default OFF)

| Flag | Default | Purpose |
|---|---|---|
| `ENABLE_COMMITMENT_CASHBACK_PASS` | `false` | Gates IRON €100 / TITANIUM €200 / OBSIDIAN €300 solo cashback passes until § 17 UStG / KWG tax & legal sign-off |
| `ENABLE_LIM_P2P_POTS` | `false` | Gates Locked-In-Mode real-money P2P pots & EU Escrow KYC onboarding until BaFin/ZAG legal/PSP clearance |
| `ENABLE_PUBLIC_SHAME_PHOTOS` | `false` | Gates public Wall of Shame mirror photos (Wall of Shame defaults to stats only) |

---

## Commitment Cashback Pass — Cashflow Reserve Rule

> **Accounting invariant:** Never spend reserved customer cashback liabilities!
>
> For every collected pass, segregate `maxCashbackCents - forfeitedCents - refundedCashbackCents` in a dedicated reserve account (see `computeCommitmentReserveSummary()` in `src/lib/engine/commitment-pass.ts`):
> `totalGrossCollectedCents === recognizedServiceRevenueCents + forfeitedRevenueCents + reservedCashbackLiabilityCents + alreadyRefundedCents`.
> Only `serviceFeeCents` (fixed annual fee) and **confirmed** `forfeitedCents` (missed finalized 4-week blocks) may be recognized as spendable operating revenue.

---

## Regulated EU Escrow Setup (Mangopay / Lemonway — Phase 2 LIM)

Once your legal entity has completed escrow-partner onboarding and BaFin/ZAG legal clearance:

### Option A — Mangopay S.A. (Luxembourg, EU)
1. Create a Mangopay account (start in Sandbox) and obtain your **Client ID**, **API Key**, and dedicated **Fees Wallet ID**.
2. Configure the webhook endpoint in the Mangopay dashboard:
   `https://<domain>/api/webhooks/escrow`
   and copy the HMAC webhook signing secret (`x-mangopay-signature`).
3. Set in `.env`:
   ```env
   ESCROW_PROVIDER=mangopay
   MANGOPAY_ENV=sandbox            # switch to `production` when live
   MANGOPAY_CLIENT_ID=<client_id>
   MANGOPAY_API_KEY=<api_key>
   MANGOPAY_WEBHOOK_SECRET=<hmac_secret>
   MANGOPAY_FEES_WALLET_ID=<fees_wallet_id>
   ENABLE_LIM_P2P_POTS=true
   ```
4. Users complete `REGULAR` KYC onboarding via Settings (`POST /api/hosted/escrow/onboard`) before bank-wire payouts are permitted.

### Option B — Lemonway SAS (Paris, EU)
1. Create a Lemonway account and obtain your **REST v2 API URL** (`https://...`), **Bearer API Key**, **Master/Commission Account ID**, and **Webhook Secret**.
2. Point Lemonway webhooks to:
   `https://<domain>/api/webhooks/escrow`
   (verified with HMAC-SHA256 `x-lemonway-signature`).
3. Set in `.env`:
   ```env
   ESCROW_PROVIDER=lemonway
   LEMONWAY_API_URL=https://<your-lemonway-endpoint>
   LEMONWAY_API_KEY=<api_key>
   LEMONWAY_ACCOUNT_ID=<account_id>
   LEMONWAY_WEBHOOK_SECRET=<hmac_secret>
   ENABLE_LIM_P2P_POTS=true
   ```

---

## License

MIT — see [`LICENSE`](./LICENSE).
