# LOCKDIN — Go-To-Market & Launch Readiness Checklist

Clear separation between **Code & Technical Controls (Done in Repository)** and **External Legal, PSP & Operational Steps (Required Before Public Hosted Launch)**.

---

## 1. Code & Technical Security/Compliance Controls (Implemented in Repo)

### Financial & Ledger Integrity
- [x] **[K-01] Hard Realized-Pot Invariant:** `computeRealizedPotCents()` strictly sums settled `lim_monthly_charge.principalAmountCents` minus settled `refund`/`dispute_clawback` minus `payout`; never pays from theoretical evaluations, unpaid/grace/defaulted rows, or platform fees.
- [x] **[K-01] `startDate` & Early-Payout Guards:** `POST /api/pacts` enforces `startDate >= today`; LIM payouts run inside `SELECT ... FOR UPDATE` transactions with 14-day chargeback hold and partial `UNIQUE (pact_id, user_id) WHERE type = 'payout'`.
- [x] **[K-02] BaFin/ZAG Feature Gate:** `ENABLE_LIM_P2P_POTS=false` by default across API and UI (EZ-Mode + Season Pass operate cleanly without P2P pot custody).
- [x] **[K-08] Webhook & Referral Integrity:** `UNIQUE (provider, external_id)` on `invoices`; Stripe (`payment_status === "paid"`, `charge.refunded`, `charge.dispute.created`) and Paddle (`±5 min` replay window + constant-time HMAC, `adjustment.created`, `transaction.refunded`) claw back commissions to `"refunded"` even when `"payable"`; 50% true net after VAT & MoR fee, 0% on penalty pots, anti-self-referral checks.
- [x] **[H-01] Server-Side Fee & Cap Enforcement:** `platformFeePct` stamped strictly server-side; `maxMonthlyPenaltyCents` bounded (`1000..100000`) and enforced consistently.
- [x] **[H-08] Transactional Group Pass 8-Guest Cap:** `group_pass_guests` with `SELECT ... FOR UPDATE` enforces max 8 unique guest users per Group Pass term.
- [x] **[M-02 / M-03] Currency Enum & Pro-Rata Tied Refunds:** `EUR`-only for EU LIM; `allTiedRefund` executes genuine pro-rata refunds instead of retaining funds, while never refunding defaulted/withdrawn losers over surviving eligible winners.
- [x] **Commitment Cashback Pass Reserve & Gate:** Default-OFF flag `ENABLE_COMMITMENT_CASHBACK_PASS=false`; `computeCommitmentReserveSummary()` enforces exact balance identity so reserved customer cashback liabilities (`maxCashbackCents - forfeitedCents - refundedCashbackCents`) remain strictly segregated from recognized service revenue; locked 52W / 3×/wk real-proof rules (zero manual check-ins, 0 freezes, 0 sick credits, 0 flex credits, `dropOffFeeCents = 0`).

### Auth, Anti-Cheat & Operational Hardening
- [x] **[K-06] Production Fail-Fast:** `config.ts` and `scripts/entrypoint.sh` exit `1` in production on weak/default `ENCRYPTION_KEY`/`CRON_SECRET` or `APP_MODE=hosted` with `MOCK_STRIPE=true`, `SMS_PROVIDER=mock`, or `MOR_PROVIDER=mock`. `devCode` is never emitted in `NODE_ENV=production`.
- [x] **[K-07] Deadlock-Free Veto & Appeal:** Single veto below group quorum cannot void; `approve` votes heal `disputed -> verified`; 1v1 LIM forbids unilateral opponent veto causing monetary penalty.
- [x] **[H-02] Verification Anti-Spoofing:** `/api/pacts/[id]/workouts` accepts only `"photo" | "manual"`; Hevy webhooks re-fetch server-side (zero `skipVerify`); external ingest enforces `≤48h` / non-future / non-finalized window; timezone changes locked during active pacts and 30-day cooldown; week finalization waits for `UTC-12 + allowLateGraceProofHours`.
- [x] **[H-06] Persistent Rate Limiting & Atomic OTP:** Postgres `rate_limits` table; `CF-Connecting-IP` trusted only when `TRUST_CLOUDFLARE=true` and stripped in `Caddyfile.example`; OTP fetches latest active (`desc(createdAt).limit(1)`), invalidates previous OTPs, and increments attempts atomically (`WHERE attempts < 5`).
- [x] **[H-07] Atomic Freezes, Retry & Cron Lock:** Atomic counter updates, no retroactive freezes, `flex` bound to `cycleRecoveryOptIn`, freeze votes locked after resolution, `retry-payment` gated to unexpired `grace_period`, cron uses `pg_try_advisory_lock` + `timingSafeEqual` and skips `defaulted` members.
- [x] **[M-01 / M-06] Defense-in-Depth:** Web Push SSRF allowlist; session revocation on password change; Strava `subscription_id` & rate limit; Stripe Connect `payouts_enabled` check; hardened media headers (`nosniff`, `CSP: default-src 'none'`, `no-store`); global `Origin` CSRF middleware; self-settlement blocked in EZ-Mode.

### EU/DE Consumer & GDPR Controls
- [x] **[K-03 / K-04]** § 312j Abs. 3 & 4 BGB order summaries + unambiguous paid CTAs + server-side `order_confirmations` logging; § 356 Abs. 4 BGB statutory Muster-Widerrufsbelehrung (digital services) + Muster-Widerrufsformular; § 312f Abs. 2 BGB durable-medium emails logged with SHA-256 `bodyHash`.
- [x] **[K-05 / H-03]** 100% free GDPR Art. 17 deletion (zero drop-off fee, removes workout/mirror photos, scrubs notes/reasons/smsLogs/activityEvents, cleans recruiting pacts); Art. 20 JSON export; Art. 9 peer masking (`flex` and `sick_credit` byte-identical `PAUSE / FLEX`); hidden foreign `declineReason`; complete `/datenschutz`.
- [x] **[H-04]** Wall of Shame defaults to stats only (`ENABLE_PUBLIC_SHAME_PHOTOS=false`), computes status strictly from finalized `weeklyEvaluations` + `makeUpCredits`, auto-hides reported photos on first report, resets `isPublicShame=false` on slot overwrite, and enforces 18+ at registration.
- [x] **[H-05 / M-04 / M-05]** Unified `LEGAL_*` env vars + § 5 DDG Impressum + DSA Art. 11/12 contact; legal footer + § 312k BGB two-step `/cancel` button on all pages (including auth & mobile); PAngV gross prices incl. VAT; MoR sole invoice separation (§ 14c UStG); unanimous Team Leaderboard opt-in; UWG demo-data labels & § 5a Abs. 4 UWG creator referral disclosure.

---

## 2. External Legal, PSP & Operational Steps (Owner Action Required Before Hosted Launch)

### Corporate & Legal (Mandatory for Hosted EU/DE Launch)
- [ ] Incorporate legal entity (e.g. UG/GmbH) or register sole proprietorship & configure all `LEGAL_*` env vars (`LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `LEGAL_EMAIL`, `LEGAL_PHONE`, `LEGAL_VAT_ID`, `LEGAL_REGISTRY`, `LEGAL_REPRESENTATIVE`, `LEGAL_DSA_EMAIL`).
- [ ] Have a German IT/consumer law attorney review `/agb`, `/datenschutz`, `/impressum`, and `/widerruf` for your exact entity details and commercial setup.
- [ ] Maintain Art. 30 DSGVO Record of Processing Activities (Verarbeitungsverzeichnis) and execute DPAs (AVVs) with all subprocessors (Hosting/DB, Paddle/Stripe, Resend/SMTP, Twilio/seven, S3/R2).

### Hosted Season Pass Launch (Safe First Launch — `ENABLE_LIM_P2P_POTS=false`)
- [ ] Complete **Paddle** (recommended MoR) or **Stripe Managed** merchant onboarding and create Solo (€19/yr gross) & Group (€39/yr gross) prices.
- [ ] Configure live `MOR_PROVIDER=paddle`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_SOLO_PRICE_ID`, `PADDLE_GROUP_PRICE_ID`, and point Paddle webhook to `https://<domain>/api/webhooks/mor`.
- [ ] Configure production transactional email (`EMAIL_PROVIDER=resend` or `smtp`) with SPF, DKIM, and DMARC verified for § 312f Abs. 2 BGB durable-medium delivery.
- [ ] Configure live SMS provider (`SMS_PROVIDER=seven` or `twilio`) and verify country allowlist (`SMS_ALLOWED_PREFIXES`) and daily cap (`SMS_DAILY_GLOBAL_LIMIT`).
- [ ] Configure S3/R2 private bucket (`STORAGE_DRIVER=s3`) with block-public-access enabled and automated PostgreSQL 16 backups.
- [ ] Set up Creator Referral payout compliance workflow (VAT/Kleinunternehmer status, invoice/credit-note verification before releasing `"payable"` -> `"paid"`).

### Commitment Cashback Pass Launch (`ENABLE_COMMITMENT_CASHBACK_PASS=true` — Tax/Legal Gate)
- [ ] Obtain written **German tax advisor sign-off (§ 17 UStG)** confirming VAT treatment and Entgeltminderung booking for conditional performance rebates vs. the fixed non-refundable service fee (`COMMITMENT_PASS_SERVICE_FEE_CENTS`, default `1900` = €19 gross).
- [ ] Confirm **KWG / ZAG boundary** with counsel: single-party conditional rebate paid strictly back to the same customer (no P2P pot, no third-party payout, no interest/yield, no wager) — ensure product marketing strictly avoids investment/deposit/gambling wording.
- [ ] Establish **segregated cashflow-reserve accounting** before enabling: **never spend reserved customer cashback liabilities** (`maxCashbackCents - forfeitedCents - refundedCashbackCents`). Reconcile daily against `computeCommitmentReserveSummary()`.
- [ ] Verify `/cancel` (`commitment_pass` option), `/widerruf` (§ 356 Abs. 4 BGB digital services), `/agb` section `(E)`, and `/datenschutz` § 147 AO retention match your live MoR / payment flow.
- [ ] Set `COMMITMENT_PASS_SERVICE_FEE_CENTS` (clamped `1000..3900`) and flip `ENABLE_COMMITMENT_CASHBACK_PASS=true` only after written sign-off.

### Enabling Locked-In-Mode P2P Pots & Regulated EU Escrow (`ENABLE_LIM_P2P_POTS=true` — Phase 2 ONLY)
- [ ] Obtain written **BaFin / ZAG legal opinion** and execute DPA/AVV with your EU escrow partner (**Mangopay S.A.**, Luxembourg, or **Lemonway SAS**, Paris — or Stripe Connect approval explicitly covering P2P accountability stake pots) before ever flipping `ENABLE_LIM_P2P_POTS=true`.
- [ ] **Option A — Mangopay EU Escrow:**
  1. Create Mangopay account (start in `sandbox`), obtain `ClientId`, `ApiKey`, and dedicated `FeesWalletId`.
  2. Configure webhook URL `https://<domain>/api/webhooks/escrow` and copy the HMAC signing secret (`x-mangopay-signature`).
  3. Set env vars: `ESCROW_PROVIDER=mangopay`, `MANGOPAY_ENV=sandbox|production`, `MANGOPAY_CLIENT_ID`, `MANGOPAY_API_KEY`, `MANGOPAY_WEBHOOK_SECRET`, `MANGOPAY_FEES_WALLET_ID`.
  4. Confirm `REGULAR` KYC onboarding flow works end-to-end before bank-wire payouts.
- [ ] **Option B — Lemonway EU Escrow:**
  1. Create Lemonway account and obtain REST v2 `API URL` (`https://...`), Bearer `API Key`, `Account ID`, and HMAC webhook secret.
  2. Configure webhook URL `https://<domain>/api/webhooks/escrow` (`x-lemonway-signature`).
  3. Set env vars: `ESCROW_PROVIDER=lemonway`, `LEMONWAY_API_URL`, `LEMONWAY_API_KEY`, `LEMONWAY_ACCOUNT_ID`, `LEMONWAY_WEBHOOK_SECRET`.
- [ ] **Option C — Stripe Connect:** Complete Stripe Connect Express platform approval and configure live `ESCROW_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, and `STRIPE_WEBHOOK_SECRET` pointing to `https://<domain>/api/webhooks/stripe`.
- [ ] Keep `ENABLE_PUBLIC_SHAME_PHOTOS=false` unless you have a dedicated 24/7 DSA moderation workflow and explicit legal sign-off on biometric/body-image publication.
