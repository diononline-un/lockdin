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
  - **Locked-In-Mode (LIM):** Behind default-OFF feature gate `ENABLE_LIM_P2P_POTS=false` until BaFin/ZAG payment-institution/escrow clearance is obtained. Enforces strict realized-pot double-entry payouts, server-side 10% service fee, monthly penalty cap, 7–14 day grace period with reminder emails, and Stripe Connect Express payouts.
  - **50% Net Creator Referral Program:** 50% of true net after VAT & MoR fee on Season Passes (strictly 0% on penalty pots), 30-day hold, automatic refund/dispute clawback, anti-self-referral checks, and § 5a Abs. 4 UWG disclosure guidance.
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
| `ENABLE_LIM_P2P_POTS` | `false` | Gates Locked-In-Mode real-money P2P pots until BaFin/ZAG legal/PSP clearance |
| `ENABLE_PUBLIC_SHAME_PHOTOS` | `false` | Gates public Wall of Shame mirror photos (Wall of Shame defaults to stats only) |

---

## License

MIT — see [`LICENSE`](./LICENSE).
