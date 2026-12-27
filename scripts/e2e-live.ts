import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import sharp from "sharp";

const PORT = 3099;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://lockdin:lockdin_dev_pass@127.0.0.1:5432/lockdin";
const ENCRYPTION_KEY = "K9x!mP2vQ7rT4wZ8nB6cF1hJ5kL3sD0a";
const CRON_SECRET = "CronSec_9f3A7b2E1d4C8h6K";
const PADDLE_WEBHOOK_SECRET = "pdl_ntfset_e2e_secret_9876543210";
const STORAGE_DIR = path.resolve(process.cwd(), ".e2e-uploads");
const CRON_ADVISORY_LOCK_ID = 88442211;

// Ensure local dynamic imports pick up the exact same production test env.
process.env.DATABASE_URL = DATABASE_URL;
process.env.ENCRYPTION_KEY = ENCRYPTION_KEY;
process.env.CRON_SECRET = CRON_SECRET;

interface CheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

const results: CheckResult[] = [];
let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed++;
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
    console.error(`  FAIL  ${name}\n        -> ${detail}`);
  }
}

function extractSessionCookie(res: Response): string | null {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (() => {
          const single = res.headers.get("set-cookie");
          return single ? [single] : [];
        })();
  for (const sc of setCookies) {
    const match = sc.match(/lockdin_session=([^;]+)/);
    if (match) return `lockdin_session=${match[1]}`;
  }
  return null;
}

async function apiFetch(
  pathname: string,
  options: {
    method?: string;
    cookie?: string | null;
    origin?: string | null;
    headers?: Record<string, string>;
    json?: unknown;
    body?: BodyInit | null;
  } = {}
): Promise<Response> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  if (options.origin !== null && ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase())) {
    headers.origin = options.origin ?? BASE_URL;
  } else if (typeof options.origin === "string") {
    headers.origin = options.origin;
  }

  let body: BodyInit | undefined = options.body ?? undefined;
  if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  }

  return fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body,
    redirect: "manual",
  });
}

function rawHttpGet(rawPath: string, cookie?: string | null): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path: rawPath,
        method: "GET",
        headers: cookie ? { Cookie: cookie } : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function waitForServer(timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait and retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Production server did not become healthy within ${timeoutMs}ms`);
}

function addDaysIso(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

async function makeTestPng(r: number, g: number, b: number, width = 64, height = 64): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

async function main(): Promise<void> {
  const { db, pool } = await import("@/db");
  const {
    activityEvents,
    contractCancellations,
    emailLogs,
    ezSettlements,
    freezeRequests,
    groupPassGuests,
    invoices,
    ledgerEntries,
    mirrorSnapshots,
    pactMembers,
    pacts,
    referralCodes,
    referralCommissions,
    sessions,
    shameReports,
    smsLogs,
    users,
    weeklyEvaluations,
    workouts,
  } = await import("@/db/schema");
  const { issueOtpCode } = await import("@/lib/auth");
  const { hmacSha256Hex, randomToken, sha256Hex } = await import("@/lib/crypto");
  const { computeRulesHash, getTodayDateInTimezone } = await import("@/lib/engine/contract");
  const { getPresetById, stampServerPactRules } = await import("@/lib/presets");

  let serverProc: ChildProcess | null = null;
  let serverLogs = "";

  try {
    console.log("1) Preparing clean local PostgreSQL 16 slate & storage dir...");
    if (existsSync(STORAGE_DIR)) {
      rmSync(STORAGE_DIR, { recursive: true, force: true });
    }

    const tablesRes = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
    );
    assert.equal(tablesRes.rows.length, 30, `Expected 30 pushed tables, got ${tablesRes.rows.length}`);
    const quoted = tablesRes.rows.map((r) => `"public"."${r.table_name}"`).join(", ");
    await pool.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);

    console.log(`2) Starting real Next.js production server on ${BASE_URL}...`);
    const nextBin = path.resolve(process.cwd(), "node_modules/.bin/next");
    serverProc = spawn(nextBin, ["start", "-H", HOST, "-p", String(PORT)], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: "production",
        APP_MODE: "selfhosted",
        APP_URL: BASE_URL,
        PORT: String(PORT),
        DATABASE_URL,
        ENCRYPTION_KEY,
        CRON_SECRET,
        PADDLE_WEBHOOK_SECRET,
        ENABLE_LIM_P2P_POTS: "false",
        ENABLE_PUBLIC_SHAME_PHOTOS: "false",
        ENABLE_INTERNAL_CRON: "false",
        TRUST_CLOUDFLARE: "false",
        TRUST_PROXY_FIRST_HOP: "false",
        STORAGE_DRIVER: "local",
        STORAGE_LOCAL_DIR: STORAGE_DIR,
        EMAIL_PROVIDER: "mock",
        SMS_PROVIDER: "mock",
        MOR_PROVIDER: "mock",
        MOCK_STRIPE: "true",
        PLATFORM_LIM_FEE_PCT: "10",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProc.stdout?.on("data", (d) => {
      serverLogs += String(d);
    });
    serverProc.stderr?.on("data", (d) => {
      serverLogs += String(d);
    });

    await waitForServer();

    const healthRes = await apiFetch("/api/health");
    await check("Health endpoint returns 200 with flags disabled by default", async () => {
      assert.equal(healthRes.status, 200);
      const data = (await healthRes.json()) as {
        ok: boolean;
        mode: string;
        features: {
          limP2pEnabled: boolean;
          commitmentCashbackEnabled: boolean;
          publicShamePhotosEnabled: boolean;
          escrowProvider: string;
        };
      };
      assert.equal(data.ok, true);
      assert.equal(data.mode, "selfhosted");
      assert.equal(data.features.limP2pEnabled, false);
      assert.equal(data.features.commitmentCashbackEnabled, false);
      assert.equal(data.features.publicShamePhotosEnabled, false);
      assert.equal(typeof data.features.escrowProvider, "string");
      assert.ok(data.features.escrowProvider.length > 0);
    });

    // =========================================================================
    // SECTION 1: Auth & Security Gates
    // =========================================================================
    console.log("\n[Suite 1] Auth & Security Gates");

    await check("Register fails without age18Confirmed: true (400)", async () => {
      const res = await apiFetch("/api/auth/register", {
        method: "POST",
        json: {
          email: "minor@example.com",
          password: "Password123!",
          displayName: "Minor",
          age18Confirmed: false,
          termsAccepted: true,
          privacyAccepted: true,
        },
      });
      assert.equal(res.status, 400);
    });

    let aliceId = "";
    let aliceCookie = "";
    let bobId = "";
    let bobCookie = "";
    let charlieId = "";
    let charlieCookie = "";

    await check("Register Alice, Bob, Charlie & verify consent timestamps in DB", async () => {
      for (const person of [
        { email: "alice@example.com", name: "Alice Power", set: (id: string, c: string) => { aliceId = id; aliceCookie = c; } },
        { email: "bob@example.com", name: "Bob Builder", set: (id: string, c: string) => { bobId = id; bobCookie = c; } },
        { email: "charlie@example.com", name: "Charlie Runner", set: (id: string, c: string) => { charlieId = id; charlieCookie = c; } },
      ]) {
        const res = await apiFetch("/api/auth/register", {
          method: "POST",
          json: {
            email: person.email,
            password: "Password123!",
            displayName: person.name,
            age18Confirmed: true,
            termsAccepted: true,
            privacyAccepted: true,
            timezone: "Europe/Berlin",
          },
        });
        assert.equal(res.status, 201, `Expected 201 registering ${person.email}`);
        const cookie = extractSessionCookie(res);
        assert.ok(cookie, `Missing session cookie for ${person.email}`);
        const data = (await res.json()) as { user: { id: string } };
        person.set(data.user.id, cookie);

        const [row] = await db.select().from(users).where(eq(users.id, data.user.id)).limit(1);
        assert.ok(row?.termsAcceptedAt, "termsAcceptedAt missing");
        assert.ok(row?.termsVersion, "termsVersion missing");
        assert.ok(row?.age18ConfirmedAt, "age18ConfirmedAt missing");
        assert.ok(row?.privacyAcceptedAt, "privacyAcceptedAt missing");
      }
    });

    await check("POST /api/auth/forgot-password in prod returns 200 { ok: true } with NO devCode", async () => {
      const res = await apiFetch("/api/auth/forgot-password", {
        method: "POST",
        json: { email: "alice@example.com" },
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as Record<string, unknown>;
      assert.equal(data.ok, true);
      assert.equal("devCode" in data, false, `Leaked devCode: ${JSON.stringify(data)}`);
    });

    await check("CSRF Middleware blocks cross-origin POST /api/pacts with 403", async () => {
      const res = await apiFetch("/api/pacts", {
        method: "POST",
        cookie: aliceCookie,
        origin: "https://evil.example",
        json: { title: "Evil Pact", startDate: "2027-01-01" },
      });
      assert.equal(res.status, 403);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "CSRF_ORIGIN_MISMATCH");
    });

    await check("Push SSRF blocks metadata endpoint http://169.254.169.254/latest/meta-data (400)", async () => {
      const res = await apiFetch("/api/push/subscribe", {
        method: "POST",
        cookie: aliceCookie,
        json: {
          endpoint: "http://169.254.169.254/latest/meta-data",
          keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
        },
      });
      assert.equal(res.status, 400);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "INVALID_PUSH_ENDPOINT");
    });

    await check("POST /api/auth/change-password revokes other active sessions (old cookie -> 401)", async () => {
      const loginRes = await apiFetch("/api/auth/login", {
        method: "POST",
        json: { email: "alice@example.com", password: "Password123!" },
      });
      assert.equal(loginRes.status, 200);
      const secondCookie = extractSessionCookie(loginRes);
      assert.ok(secondCookie);

      const changeRes = await apiFetch("/api/auth/change-password", {
        method: "POST",
        cookie: secondCookie,
        json: { currentPassword: "Password123!", newPassword: "NewPassword456!" },
      });
      assert.equal(changeRes.status, 200);

      const oldSessionMe = await apiFetch("/api/auth/me", { cookie: aliceCookie });
      assert.equal(oldSessionMe.status, 401);

      const newSessionMe = await apiFetch("/api/auth/me", { cookie: secondCookie });
      assert.equal(newSessionMe.status, 200);

      // Update aliceCookie to the active surviving session.
      aliceCookie = secondCookie;
    });

    await check("OTP ordering invalidates OTP #1 on OTP #2 issue & caps wrong guesses at 5 [H-06]", async () => {
      const otp1 = await issueOtpCode({ userId: charlieId, purpose: "password_reset", target: "charlie@example.com", ttlMinutes: 10 });
      const otp2 = await issueOtpCode({ userId: charlieId, purpose: "password_reset", target: "charlie@example.com", ttlMinutes: 10 });
      assert.notEqual(otp1.id, otp2.id);

      const statuses: number[] = [];
      // Attempting OTP #1 must fail AND counts against the latest active OTP (#2)'s 5-attempt cap.
      if (otp1.code !== otp2.code) {
        const useOld = await apiFetch("/api/auth/reset-password", {
          method: "POST",
          json: { email: "charlie@example.com", code: otp1.code, newPassword: "NewPassword789!" },
        });
        statuses.push(useOld.status);
      }

      // Remaining wrong guesses until 5 total attempts: 1..4 -> 400 OTP_INVALID, 5th -> 429 OTP_LOCKED.
      const wrongCode = otp2.code === "000000" ? "999999" : "000000";
      while (statuses.length < 5) {
        const res = await apiFetch("/api/auth/reset-password", {
          method: "POST",
          json: { email: "charlie@example.com", code: wrongCode, newPassword: "NewPassword789!" },
        });
        statuses.push(res.status);
      }
      assert.deepEqual(statuses, [400, 400, 400, 400, 429]);

      // Even the CORRECT code on the 6th try must be rejected as locked (429).
      const afterLock = await apiFetch("/api/auth/reset-password", {
        method: "POST",
        json: { email: "charlie@example.com", code: otp2.code, newPassword: "NewPassword789!" },
      });
      assert.equal(afterLock.status, 429);
    });

    // =========================================================================
    // SECTION 2: Pact Lifecycle, Invariants & Anti-Cheat
    // =========================================================================
    console.log("\n[Suite 2] Pact Lifecycle, Invariants & Anti-Cheat");

    const todayBerlin = getTodayDateInTimezone("Europe/Berlin");

    await check("Past startDate (2020-01-01) rejected with 400 [K-01]", async () => {
      const res = await apiFetch("/api/pacts", {
        method: "POST",
        cookie: aliceCookie,
        json: {
          title: "Backdated Pact",
          presetId: "standard_pact",
          stakeMode: "ez_mode",
          startDate: "2020-01-01",
        },
      });
      assert.equal(res.status, 400);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "PAST_START_DATE");
    });

    await check("LIM pact rejected with 403 when ENABLE_LIM_P2P_POTS=false [K-02]", async () => {
      const res = await apiFetch("/api/pacts", {
        method: "POST",
        cookie: aliceCookie,
        json: {
          title: "LIM Blocked Pact",
          presetId: "standard_pact",
          stakeMode: "locked_in_mode",
          payoutRule: "low_miss_split",
          startDate: todayBerlin,
          orderConfirmation: { ctaLabel: "Zahlungspflichtig bestellen", withdrawalConsentChecked: true },
        },
      });
      assert.equal(res.status, 403);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "LIM_DISABLED");
    });

    await check("Commitment Pass checkout (403 COMMITMENT_PASS_DISABLED), Escrow onboard (403 LIM_P2P_DISABLED), and Escrow webhook fail-closed (401/403)", async () => {
      const cpRes = await apiFetch("/api/hosted/commitment-pass/checkout", {
        method: "POST",
        cookie: aliceCookie,
        json: {
          tier: "iron",
          payoutCadence: "year_end",
          ctaLabel: "Zahlungspflichtig bestellen",
          withdrawalConsentChecked: true,
        },
      });
      assert.equal(cpRes.status, 403);
      const cpData = (await cpRes.json()) as { error: string };
      assert.equal(cpData.error, "COMMITMENT_PASS_DISABLED");

      const onboardRes = await apiFetch("/api/hosted/escrow/onboard", {
        method: "POST",
        cookie: aliceCookie,
      });
      assert.equal(onboardRes.status, 403);
      const onboardData = (await onboardRes.json()) as { error: string };
      assert.equal(onboardData.error, "LIM_P2P_DISABLED");

      const whRes = await apiFetch("/api/webhooks/escrow", {
        method: "POST",
        origin: null,
        headers: {
          "content-type": "application/json",
          "x-mock-escrow-signature": "0".repeat(64),
        },
        body: JSON.stringify({ EventType: "KYC_SUCCEEDED", ResourceId: "mock_user_1" }),
      });
      assert.ok(
        whRes.status === 401 || whRes.status === 403,
        `Expected 401 or 403 from /api/webhooks/escrow, got ${whRes.status}`
      );
    });

    let pactId = "";
    let inviteCode = "";

    await check("Create EZ-Mode pact spoofing platformFeePct: 0 -> server stamps 10 & logs § 312f email [H-01]", async () => {
      const res = await apiFetch("/api/pacts", {
        method: "POST",
        cookie: aliceCookie,
        json: {
          title: "E2E Iron Squad",
          presetId: "standard_pact",
          stakeMode: "ez_mode",
          payoutRule: "low_miss_split",
          durationWeeks: 12,
          workoutsPerWeek: 3,
          penaltyCents: 2000,
          currency: "EUR",
          startDate: todayBerlin,
          rules: {
            platformFeePct: 0,
            requireDay1MirrorPhoto: false,
            annualFreezeAllowance: 2,
            sickDaysPerYear: 12,
            allowCycleRecoveryFlex: true,
            monthlyFlexCredits: 1,
          },
        },
      });
      assert.equal(res.status, 201);
      const data = (await res.json()) as {
        pact: { id: string; inviteCode: string; rulesJson: { platformFeePct: number; dropOffFeeCents: number } };
      };
      pactId = data.pact.id;
      inviteCode = data.pact.inviteCode;
      assert.equal(data.pact.rulesJson.platformFeePct, 10, "Server failed to override platformFeePct");
      assert.equal(data.pact.rulesJson.dropOffFeeCents, 0);

      const mails = await db.select().from(emailLogs).where(eq(emailLogs.userId, aliceId));
      const contractMail = mails.find((m) => m.template === "contract_confirmation");
      assert.ok(contractMail, "Missing § 312f contract confirmation email log");
      assert.match(contractMail.bodyHash, /^[0-9a-f]{64}$/);
    });

    await check("Bob (target 2) & Charlie (target 4) join and Alice starts pact", async () => {
      const jBob = await apiFetch(`/api/join/${inviteCode}`, {
        method: "POST",
        cookie: bobCookie,
        json: { targetWorkoutsPerWeek: 2 },
      });
      assert.equal(jBob.status, 201);

      const jCharlie = await apiFetch(`/api/join/${inviteCode}`, {
        method: "POST",
        cookie: charlieCookie,
        json: { targetWorkoutsPerWeek: 4 },
      });
      assert.equal(jCharlie.status, 201);

      const startRes = await apiFetch(`/api/pacts/${pactId}/start`, {
        method: "POST",
        cookie: aliceCookie,
      });
      assert.equal(startRes.status, 200);
      const startData = (await startRes.json()) as { pact: { status: string } };
      assert.equal(startData.pact.status, "active");
    });

    await check("PATCH /api/auth/me timezone change blocked while pact is active (409 TIMEZONE_LOCKED_ACTIVE_PACT) [H-02]", async () => {
      const res = await apiFetch("/api/auth/me", {
        method: "PATCH",
        cookie: aliceCookie,
        json: { timezone: "America/New_York" },
      });
      // NOTE: Actual API returns 409 Conflict (TIMEZONE_LOCKED_ACTIVE_PACT) rather than 400.
      assert.equal(res.status, 409);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "TIMEZONE_LOCKED_ACTIVE_PACT");
    });

    await check("Workout source spoofing (source: 'hevy') rejected with 400 [H-02]", async () => {
      const res = await apiFetch(`/api/pacts/${pactId}/workouts`, {
        method: "POST",
        cookie: aliceCookie,
        json: { source: "hevy", category: "gym", title: "Fake Hevy", durationMinutes: 60 },
      });
      assert.equal(res.status, 400);
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, "SOURCE_FORBIDDEN");
    });

    const alicePng = await makeTestPng(200, 255, 0);
    const bobPng = await makeTestPng(255, 90, 31);
    let aliceWorkoutId = "";
    let alicePhotoKey = "";
    let bobPhotoKey = "";

    await check("Upload real PNG workout photo -> EXIF stripped, stored outside public/, duplicate returns 409", async () => {
      const fd = new FormData();
      fd.set("source", "photo");
      fd.set("category", "gym");
      fd.set("title", "Alice Push Day");
      fd.set("note", "Alice secret workout note");
      fd.set("durationMinutes", "60");
      fd.set("photo", new Blob([new Uint8Array(alicePng)], { type: "image/png" }), "proof.png");

      const res = await apiFetch(`/api/pacts/${pactId}/workouts`, {
        method: "POST",
        cookie: aliceCookie,
        body: fd,
      });
      assert.equal(res.status, 201);
      const data = (await res.json()) as { workout: { id: string; hasPhoto: boolean; status: string } };
      aliceWorkoutId = data.workout.id;
      assert.equal(data.workout.hasPhoto, true);
      assert.equal(data.workout.status, "verified");

      const [wRow] = await db.select().from(workouts).where(eq(workouts.id, aliceWorkoutId)).limit(1);
      assert.ok(wRow?.photoStorageKey);
      alicePhotoKey = wRow.photoStorageKey;
      const diskPath = path.resolve(STORAGE_DIR, alicePhotoKey);
      assert.ok(existsSync(diskPath), `Expected stored file at ${diskPath}`);
      assert.equal(diskPath.includes(`${path.sep}public${path.sep}`), false);
      const meta = await sharp(diskPath).metadata();
      assert.equal(meta.format, "webp");
      assert.equal(meta.exif, undefined);

      // Re-upload identical photo -> 409 DUPLICATE_PHOTO
      const fdDup = new FormData();
      fdDup.set("source", "photo");
      fdDup.set("category", "gym");
      fdDup.set("title", "Duplicate Proof");
      fdDup.set("durationMinutes", "50");
      fdDup.set("photo", new Blob([new Uint8Array(alicePng)], { type: "image/png" }), "dup.png");
      const dupRes = await apiFetch(`/api/pacts/${pactId}/workouts`, {
        method: "POST",
        cookie: aliceCookie,
        body: fdDup,
      });
      assert.equal(dupRes.status, 409);
      const dupData = (await dupRes.json()) as { error: string };
      assert.equal(dupData.error, "DUPLICATE_PHOTO");

      // Bob uploads his own workout photo (will be verified deleted on GDPR Art. 17 delete)
      const fdBob = new FormData();
      fdBob.set("source", "photo");
      fdBob.set("category", "cardio");
      fdBob.set("title", "Bob Cardio");
      fdBob.set("note", "Bob private note to erase");
      fdBob.set("durationMinutes", "50");
      fdBob.set("photo", new Blob([new Uint8Array(bobPng)], { type: "image/png" }), "bob.png");
      const bobRes = await apiFetch(`/api/pacts/${pactId}/workouts`, {
        method: "POST",
        cookie: bobCookie,
        body: fdBob,
      });
      assert.equal(bobRes.status, 201);
      const bobData = (await bobRes.json()) as { workout: { id: string } };
      const [bw] = await db.select().from(workouts).where(eq(workouts.id, bobData.workout.id)).limit(1);
      assert.ok(bw?.photoStorageKey);
      bobPhotoKey = bw.photoStorageKey;
    });

    await check("Media route /api/media/...: 200+hardened headers for member, 401/403 for outsider, 400/403 for traversal", async () => {
      const okRes = await apiFetch(`/api/media/${alicePhotoKey}`, { cookie: bobCookie });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(okRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
      assert.ok(okRes.headers.get("cache-control")?.includes("no-store"));

      const unauthRes = await apiFetch(`/api/media/${alicePhotoKey}`);
      assert.equal(unauthRes.status, 401);

      // Register/insert non-member user directly (avoiding register IP rate limit budget)
      const [outsider] = await db
        .insert(users)
        .values({
          email: "outsider@example.com",
          normalizedEmail: "outsider@example.com",
          passwordHash: "not-used",
          displayName: "Outsider",
          avatarInitials: "OU",
        })
        .returning();
      const outsiderToken = randomToken(32);
      await db.insert(sessions).values({
        userId: outsider.id,
        tokenHash: sha256Hex(outsiderToken),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const outsiderCookie = `lockdin_session=${outsiderToken}`;

      const forbiddenRes = await apiFetch(`/api/media/${alicePhotoKey}`, { cookie: outsiderCookie });
      assert.equal(forbiddenRes.status, 403);

      const travEncoded = await rawHttpGet("/api/media/workouts/%2e%2e/%2e%2e/secret.webp", bobCookie);
      assert.ok([400, 403, 404].includes(travEncoded.status), `Unexpected traversal status ${travEncoded.status}`);
      const travRaw = await rawHttpGet("/api/media/workouts/../../etc/passwd", bobCookie);
      assert.ok([400, 403, 404].includes(travRaw.status), `Unexpected raw traversal status ${travRaw.status}`);
    });

    await check("Veto quorum [K-07]: single veto by Bob in 3-member pact does NOT void Alice's workout; approve keeps verified", async () => {
      const vetoRes = await apiFetch(`/api/workouts/${aliceWorkoutId}/vote`, {
        method: "POST",
        cookie: bobCookie,
        json: { vote: "veto", reason: "Looks suspicious" },
      });
      assert.equal(vetoRes.status, 200);
      const vetoData = (await vetoRes.json()) as { status: string; quorum: number; vetoCount: number };
      assert.equal(vetoData.quorum, 2);
      assert.equal(vetoData.vetoCount, 1);
      assert.equal(vetoData.status, "verified");

      const approveRes = await apiFetch(`/api/workouts/${aliceWorkoutId}/vote`, {
        method: "POST",
        cookie: charlieCookie,
        json: { vote: "approve" },
      });
      assert.equal(approveRes.status, 200);
      const approveData = (await approveRes.json()) as { status: string; approveCount: number };
      assert.equal(approveData.status, "verified");
      assert.equal(approveData.approveCount, 1);
    });

    await check("Freezes & Art. 9 [H-03, H-07]: peer view masks sick_credit and flex identically; retroactive & exhausted blocked", async () => {
      // Bob grants Art. 9 consent and opts into cycleRecoveryOptIn
      assert.equal(
        (await apiFetch("/api/account/art9-consent", { method: "POST", cookie: bobCookie, json: { consent: true } })).status,
        200
      );
      assert.equal(
        (await apiFetch("/api/auth/me", { method: "PATCH", cookie: bobCookie, json: { cycleRecoveryOptIn: true } })).status,
        200
      );

      // Alice uses sick_credit on week 0
      const aliceSick = await apiFetch(`/api/pacts/${pactId}/freezes`, {
        method: "POST",
        cookie: aliceCookie,
        json: { type: "sick_credit", weekIndex: 0, reason: "Migraine" },
      });
      assert.equal(aliceSick.status, 201);

      // Bob uses flex on week 0
      const bobFlex = await apiFetch(`/api/pacts/${pactId}/freezes`, {
        method: "POST",
        cookie: bobCookie,
        json: { type: "flex", weekIndex: 0, reason: "Cycle day 1" },
      });
      assert.equal(bobFlex.status, 201);

      // Charlie loads War Room -> Alice & Bob freezes MUST mask identically
      const wrRes = await apiFetch(`/api/pacts/${pactId}`, { cookie: charlieCookie });
      assert.equal(wrRes.status, 200);
      const wr = (await wrRes.json()) as {
        freezes: Array<{ userId: string; type: string; displayType: string; reason: string; isOwn: boolean }>;
      };
      const aliceView = wr.freezes.find((f) => f.userId === aliceId);
      const bobView = wr.freezes.find((f) => f.userId === bobId);
      assert.ok(aliceView && bobView);
      const normalize = (x: typeof aliceView) => ({ type: x.type, displayType: x.displayType, reason: x.reason, isOwn: x.isOwn });
      assert.equal(JSON.stringify(normalize(aliceView)), JSON.stringify(normalize(bobView)));
      assert.deepEqual(normalize(aliceView), {
        type: "pause",
        displayType: "pause",
        reason: "PAUSE / FLEX",
        isOwn: false,
      });

      // Retroactive weekIndex: -1 -> 400
      const retroNeg = await apiFetch(`/api/pacts/${pactId}/freezes`, {
        method: "POST",
        cookie: aliceCookie,
        json: { type: "vacation", weekIndex: -1 },
      });
      assert.equal(retroNeg.status, 400);

      // Exhaust Alice's 2 vacation freezes (week 1 & 2 ok, week 3 rejected 400)
      assert.equal(
        (await apiFetch(`/api/pacts/${pactId}/freezes`, { method: "POST", cookie: aliceCookie, json: { type: "vacation", weekIndex: 1 } })).status,
        201
      );
      assert.equal(
        (await apiFetch(`/api/pacts/${pactId}/freezes`, { method: "POST", cookie: aliceCookie, json: { type: "vacation", weekIndex: 2 } })).status,
        201
      );
      const exhausted = await apiFetch(`/api/pacts/${pactId}/freezes`, {
        method: "POST",
        cookie: aliceCookie,
        json: { type: "vacation", weekIndex: 3 },
      });
      assert.equal(exhausted.status, 400);
      assert.equal(((await exhausted.json()) as { error: string }).error, "FREEZE_ALLOWANCE_EXHAUSTED");
    });

    await check("EZ-Settle [M-01, H-03]: self-settle blocked, secret declineReason hidden from activity, confirmed reduces balance", async () => {
      const selfRes = await apiFetch(`/api/pacts/${pactId}/ez-settle`, {
        method: "POST",
        cookie: aliceCookie,
        json: { fromUserId: aliceId, toUserId: aliceId, amountCents: 1000 },
      });
      assert.equal(selfRes.status, 400);
      assert.equal(((await selfRes.json()) as { error: string }).error, "SELF_SETTLEMENT_FORBIDDEN");

      // Seed finalized week evaluation where Bob owes Alice 4000c
      await db.insert(weeklyEvaluations).values([
        { pactId, userId: aliceId, weekIndex: 10, targetWorkouts: 3, completedWorkouts: 3, completedUnits: 6, missedWorkouts: 0, missedUnits: 0, penaltyCents: 0, finalizedAt: new Date() },
        { pactId, userId: charlieId, weekIndex: 10, targetWorkouts: 4, completedWorkouts: 4, completedUnits: 8, missedWorkouts: 0, missedUnits: 0, penaltyCents: 0, finalizedAt: new Date() },
        { pactId, userId: bobId, weekIndex: 10, targetWorkouts: 2, completedWorkouts: 0, completedUnits: 0, missedWorkouts: 2, missedUnits: 4, penaltyCents: 4000, finalizedAt: new Date() },
      ]);

      // Bob sends 1500c settlement -> Alice declines with secret declineReason
      const s1Res = await apiFetch(`/api/pacts/${pactId}/ez-settle`, {
        method: "POST",
        cookie: bobCookie,
        json: { toUserId: aliceId, amountCents: 1500 },
      });
      assert.equal(s1Res.status, 201);
      const s1Id = ((await s1Res.json()) as { settlement: { id: string } }).settlement.id;

      const secretReason = "PRIVATE_DECLINE_NOTE_XYZ_99";
      const declineRes = await apiFetch(`/api/pacts/${pactId}/ez-settle`, {
        method: "PATCH",
        cookie: aliceCookie,
        json: { settlementId: s1Id, action: "decline", declineReason: secretReason },
      });
      assert.equal(declineRes.status, 200);

      // Charlie loads War Room: MUST NOT see secret declineReason anywhere!
      const charlieWr = await (await apiFetch(`/api/pacts/${pactId}`, { cookie: charlieCookie })).text();
      assert.equal(charlieWr.includes(secretReason), false, "declineReason leaked to third party!");

      // Bob sends another 1500c -> Charlie (higher-target winner: target 4 > Alice target 3) confirms -> balance drops from 4000 to 2500
      const s2Res = await apiFetch(`/api/pacts/${pactId}/ez-settle`, {
        method: "POST",
        cookie: bobCookie,
        json: { toUserId: charlieId, amountCents: 1500 },
      });
      assert.equal(s2Res.status, 201);
      const s2Id = ((await s2Res.json()) as { settlement: { id: string } }).settlement.id;
      const confirmRes = await apiFetch(`/api/pacts/${pactId}/ez-settle`, {
        method: "PATCH",
        cookie: charlieCookie,
        json: { settlementId: s2Id, action: "confirm" },
      });
      assert.equal(confirmRes.status, 200);

      const wrAfter = (await (await apiFetch(`/api/pacts/${pactId}`, { cookie: aliceCookie })).json()) as {
        settlement: {
          openTransfers: Array<{ fromUserId: string; toUserId: string; amountCents: number }>;
          members: Array<{ userId: string; unusedSickCredits: number | null; healthBonusWeightPct: number | null }>;
        };
      };
      const totalOpen = wrAfter.settlement.openTransfers.reduce((sum, t) => sum + t.amountCents, 0);
      assert.equal(totalOpen, 2500);
      // RT-K01 regression check: peer unusedSickCredits & healthBonusWeightPct MUST be null for other members!
      const bobSettlementPeer = wrAfter.settlement.members.find((m) => m.userId === bobId);
      assert.equal(bobSettlementPeer?.unusedSickCredits, null);
      assert.equal(bobSettlementPeer?.healthBonusWeightPct, null);
    });

    await check("Unanimous Team Leaderboard [M-04]: absent with 1 consent, visible ONLY after all 3 consent", async () => {
      assert.equal(
        (await apiFetch(`/api/pacts/${pactId}`, { method: "PATCH", cookie: aliceCookie, json: { teamLeaderboardConsent: true } })).status,
        200
      );
      const tryEnableEarly = await apiFetch(`/api/pacts/${pactId}`, {
        method: "PATCH",
        cookie: aliceCookie,
        json: { teamLeaderboardOptIn: true },
      });
      assert.equal(tryEnableEarly.status, 400);

      const lb1 = (await (await apiFetch("/api/public/leaderboard")).json()) as { teams: Array<{ pactId: string }> };
      assert.equal(lb1.teams.some((t) => t.pactId === pactId), false);

      assert.equal(
        (await apiFetch(`/api/pacts/${pactId}`, { method: "PATCH", cookie: bobCookie, json: { teamLeaderboardConsent: true } })).status,
        200
      );
      assert.equal(
        (await apiFetch(`/api/pacts/${pactId}`, { method: "PATCH", cookie: charlieCookie, json: { teamLeaderboardConsent: true } })).status,
        200
      );
      const enableOk = await apiFetch(`/api/pacts/${pactId}`, {
        method: "PATCH",
        cookie: aliceCookie,
        json: { teamLeaderboardOptIn: true },
      });
      assert.equal(enableOk.status, 200);

      const lb2 = (await (await apiFetch("/api/public/leaderboard")).json()) as { teams: Array<{ pactId: string }> };
      assert.equal(lb2.teams.some((t) => t.pactId === pactId), true);
    });

    await check("Group Pass 8-guest cap enforced transactionally via HTTP [H-08]", async () => {
      const [owner] = await db
        .insert(users)
        .values({
          email: "passowner@example.com",
          normalizedEmail: "passowner@example.com",
          passwordHash: "not-used",
          displayName: "Pass Owner",
          avatarInitials: "PO",
          seasonPassTier: "group",
          seasonPassExpiresAt: new Date(Date.now() + 86400_000 * 365),
          seasonPassExternalId: "grp_pass_e2e_1",
        })
        .returning();

      const rulesJson = stampServerPactRules(getPresetById("standard_pact").defaults.rules);
      const gpInvite = "GRPCAP08";
      const rulesHash = computeRulesHash({
        title: "Group Cap Pact",
        stakeMode: "ez_mode",
        payoutRule: "low_miss_split",
        durationWeeks: 12,
        workoutsPerWeek: 3,
        penaltyCents: 1000,
        currency: "EUR",
        startDate: todayBerlin,
        rulesJson,
      });
      await db.insert(pacts).values({
        creatorId: owner.id,
        title: "Group Cap Pact",
        presetId: "standard_pact",
        stakeMode: "ez_mode",
        payoutRule: "low_miss_split",
        status: "recruiting",
        durationWeeks: 12,
        workoutsPerWeek: 3,
        penaltyCents: 1000,
        currency: "EUR",
        startDate: todayBerlin,
        rulesJson,
        rulesHash,
        inviteCode: gpInvite,
        fundedByGroupPassOwnerId: owner.id,
      });

      for (let i = 1; i <= 9; i++) {
        const [guest] = await db
          .insert(users)
          .values({
            email: `guest${i}@example.com`,
            normalizedEmail: `guest${i}@example.com`,
            passwordHash: "not-used",
            displayName: `Guest ${i}`,
            avatarInitials: `G${i}`,
          })
          .returning();
        const tok = randomToken(32);
        await db.insert(sessions).values({
          userId: guest.id,
          tokenHash: sha256Hex(tok),
          expiresAt: new Date(Date.now() + 3600_000),
        });
        const res = await apiFetch(`/api/join/${gpInvite}`, {
          method: "POST",
          cookie: `lockdin_session=${tok}`,
          json: { targetWorkoutsPerWeek: 3 },
        });
        if (i <= 8) {
          assert.equal(res.status, 201, `Guest ${i} should succeed`);
        } else {
          assert.equal(res.status, 403, `Guest 9 must be blocked with 403`);
          assert.equal(((await res.json()) as { error: string }).error, "GROUP_PASS_GUEST_LIMIT_REACHED");
        }
      }
      const rows = await db.select().from(groupPassGuests).where(eq(groupPassGuests.passOwnerId, owner.id));
      assert.equal(rows.length, 8);
    });

    // =========================================================================
    // SECTION 3: Wall of Shame, Auto-Hide & GDPR Art. 17/20 + § 312k
    // =========================================================================
    console.log("\n[Suite 3] Wall of Shame, Auto-Hide & GDPR Art. 17/20 + § 312k");

    let aliceSnapId = "";

    await check("Mirror capsule overwrite resets isPublicShame=false; shame-media 403 when flag off; first report auto-hides", async () => {
      const m1 = new FormData();
      m1.set("monthNumber", "0");
      m1.set("photo", new Blob([new Uint8Array(await makeTestPng(10, 20, 30))], { type: "image/png" }), "m1.png");
      const r1 = await apiFetch(`/api/pacts/${pactId}/capsule`, { method: "POST", cookie: aliceCookie, body: m1 });
      assert.equal(r1.status, 201);
      aliceSnapId = ((await r1.json()) as { snapshot: { id: string } }).snapshot.id;

      // Simulate previously enabled public shame flag directly in DB
      await db.update(mirrorSnapshots).set({ isPublicShame: true }).where(eq(mirrorSnapshots.id, aliceSnapId));

      // Disabled globally -> 403
      const shameMediaRes = await apiFetch(`/api/public/shame-media/${aliceSnapId}`);
      assert.equal(shameMediaRes.status, 403);

      // Overwrite capsule -> resets isPublicShame = false
      const m2 = new FormData();
      m2.set("monthNumber", "0");
      m2.set("photo", new Blob([new Uint8Array(await makeTestPng(40, 50, 60))], { type: "image/png" }), "m2.png");
      const r2 = await apiFetch(`/api/pacts/${pactId}/capsule`, { method: "POST", cookie: aliceCookie, body: m2 });
      assert.equal(r2.status, 201);
      const r2Data = (await r2.json()) as { snapshot: { isPublicShame: boolean; moderationStatus: string } };
      assert.equal(r2Data.snapshot.isPublicShame, false);
      assert.equal(r2Data.snapshot.moderationStatus, "ok");

      // Re-enable in DB and submit FIRST unauthenticated Notice-and-Action report -> immediately "reported"
      await db.update(mirrorSnapshots).set({ isPublicShame: true }).where(eq(mirrorSnapshots.id, aliceSnapId));
      const reportRes = await apiFetch("/api/public/shame-report", {
        method: "POST",
        json: { snapshotId: aliceSnapId, reason: "Unauthorized image concern" },
      });
      assert.equal(reportRes.status, 201);
      const repData = (await reportRes.json()) as { moderationStatus: string };
      assert.equal(repData.moderationStatus, "reported");
      const [snapAfter] = await db.select().from(mirrorSnapshots).where(eq(mirrorSnapshots.id, aliceSnapId)).limit(1);
      assert.equal(snapAfter?.moderationStatus, "reported");
      const repRows = await db.select().from(shameReports).where(eq(shameReports.snapshotId, aliceSnapId));
      assert.equal(repRows.length, 1);
    });

    await check("POST /api/account/cancel-contract (§ 312k) works unauthenticated with durable-medium email proof", async () => {
      const res = await apiFetch("/api/account/cancel-contract", {
        method: "POST",
        origin: BASE_URL,
        json: {
          email: "charlie@example.com",
          contractType: "season_pass",
          effectiveMode: "end_of_term",
          reason: "E2E statutory cancellation test",
        },
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { ok: boolean; cancellationId: string };
      assert.equal(data.ok, true);
      assert.ok(data.cancellationId);

      const [cRow] = await db.select().from(contractCancellations).where(eq(contractCancellations.id, data.cancellationId)).limit(1);
      assert.ok(cRow?.confirmationEmailId);
      const [mRow] = await db.select().from(emailLogs).where(eq(emailLogs.id, cRow.confirmationEmailId)).limit(1);
      assert.equal(mRow?.template, "cancellation_confirmation");
      assert.match(mRow?.bodyHash ?? "", /^[0-9a-f]{64}$/);
    });

    await check("GET /api/account/export returns complete GDPR Art. 20 JSON bundle", async () => {
      const res = await apiFetch("/api/account/export", { cookie: bobCookie });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get("content-type")?.includes("application/json"));
      assert.ok(res.headers.get("content-disposition")?.includes("attachment"));
      const bundle = (await res.json()) as Record<string, unknown>;
      assert.equal(bundle.format, "GDPR_ART_20_DATA_EXPORT");
      for (const key of [
        "profile",
        "memberships",
        "workouts",
        "freezes",
        "evaluations",
        "makeups",
        "ledger",
        "ezSettlements",
        "mirrorSnapshots",
        "invoices",
        "referrals",
        "smsLogs",
        "emailLogs",
        "orderConfirmations",
        "contractCancellations",
      ]) {
        assert.ok(key in bundle, `Export missing key: ${key}`);
      }
    });

    await check("POST /api/account/delete for Bob is FREE, deletes files, scrubs PII/notes/logs, clears flags & invalidates session", async () => {
      // Seed an smsLog, freeze note, mirror photo, and activity message for Bob
      await db.insert(smsLogs).values({
        userId: bobId,
        toNumber: "+491701234567",
        toNumberHash: sha256Hex("+491701234567"),
        purpose: "otp",
        provider: "mock",
        status: "sent",
      });
      await db.insert(activityEvents).values({
        pactId,
        userId: bobId,
        eventType: "custom_note",
        payloadJson: { message: "Bob private message", weekIndex: 0 },
      });
      const bm = new FormData();
      bm.set("monthNumber", "0");
      bm.set("photo", new Blob([new Uint8Array(await makeTestPng(80, 90, 100))], { type: "image/png" }), "bm.png");
      const bmRes = await apiFetch(`/api/pacts/${pactId}/capsule`, { method: "POST", cookie: bobCookie, body: bm });
      assert.equal(bmRes.status, 201);
      const bobMirrorKey = ((await bmRes.json()) as { snapshot: { storageKey: string } }).snapshot.storageKey;
      assert.equal(existsSync(path.resolve(STORAGE_DIR, bobMirrorKey)), true);
      assert.equal(existsSync(path.resolve(STORAGE_DIR, bobPhotoKey)), true);

      const delRes = await apiFetch("/api/account/delete", {
        method: "POST",
        cookie: bobCookie,
        json: { confirm: "DELETE" },
      });
      assert.equal(delRes.status, 200);
      const delData = (await delRes.json()) as { ok: boolean; dropOffFeeCents: number; deletedObjects: number };
      assert.equal(delData.ok, true);
      assert.equal(delData.dropOffFeeCents, 0);
      assert.equal(delData.deletedObjects, 2);

      // Physical files deleted from disk
      assert.equal(existsSync(path.resolve(STORAGE_DIR, bobPhotoKey)), false);
      assert.equal(existsSync(path.resolve(STORAGE_DIR, bobMirrorKey)), false);

      // Zero fee ledger entries for Bob
      const bobLedger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.userId, bobId));
      assert.equal(bobLedger.length, 0);

      // User scrubbed & public flags cleared
      const [bobRow] = await db.select().from(users).where(eq(users.id, bobId)).limit(1);
      assert.ok(bobRow?.deletedAt);
      assert.equal(bobRow?.displayName, "Deleted User");
      assert.equal(bobRow?.publicLeaderboardOptIn, false);
      assert.equal(bobRow?.publicShameOptIn, false);
      assert.equal(bobRow?.publicShamePhotosOptIn, false);
      assert.equal(bobRow?.cycleRecoveryOptIn, false);

      // Workout note, freeze reason, smsLogs, activityEvents scrubbed
      const bobWorkouts = await db.select().from(workouts).where(eq(workouts.userId, bobId));
      assert.ok(bobWorkouts.every((w) => w.note === null && w.photoStorageKey === null && w.photoSha256 === null));
      const bobFreezes = await db.select().from(freezeRequests).where(eq(freezeRequests.userId, bobId));
      assert.ok(bobFreezes.every((f) => f.reason === null));
      const bobSms = await db.select().from(smsLogs).where(eq(smsLogs.userId, bobId));
      assert.ok(bobSms.every((s) => s.toNumber === "[deleted]"));
      const bobEvents = await db.select().from(activityEvents).where(eq(activityEvents.userId, bobId));
      assert.ok(bobEvents.every((e) => !e.payloadJson?.message));

      // Session invalidated
      assert.equal((await apiFetch("/api/auth/me", { cookie: bobCookie })).status, 401);
    });

    // =========================================================================
    // SECTION 4: Webhooks, Referrals, Cron & Legal Pages
    // =========================================================================
    console.log("\n[Suite 4] Webhooks, Referrals, Cron & Legal Pages");

    await check("Cron auth rejects wrong secret (401), skips when advisory lock held, skips defaulted members [H-07]", async () => {
      const badRes = await apiFetch("/api/cron/run", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" },
      });
      assert.equal(badRes.status, 401);

      // Hold advisory lock from separate pg Client
      const locker = new Client({ connectionString: DATABASE_URL });
      await locker.connect();
      try {
        const lockQ = await locker.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [CRON_ADVISORY_LOCK_ID]);
        assert.equal(lockQ.rows[0]?.locked, true);

        const skippedRes = await apiFetch("/api/cron/run", {
          method: "POST",
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        });
        assert.equal(skippedRes.status, 200);
        const skippedData = (await skippedRes.json()) as { skipped: boolean; reason?: string };
        assert.equal(skippedData.skipped, true);
        assert.equal(skippedData.reason, "LOCK_HELD");
      } finally {
        await locker.query("SELECT pg_advisory_unlock($1)", [CRON_ADVISORY_LOCK_ID]);
        await locker.end();
      }

      // Create a past-startDate active pact with 1 active + 1 defaulted member
      const oldStart = addDaysIso(todayBerlin, -14);
      const cRules = stampServerPactRules({
        ...getPresetById("standard_pact").defaults.rules,
        makeUpWindowWeeks: 0,
        allowLateGraceProofHours: 0,
      });
      const [cronPact] = await db
        .insert(pacts)
        .values({
          creatorId: aliceId,
          title: "Cron Eval Pact",
          presetId: "standard_pact",
          stakeMode: "ez_mode",
          payoutRule: "low_miss_split",
          status: "active",
          durationWeeks: 4,
          workoutsPerWeek: 2,
          penaltyCents: 1000,
          currency: "EUR",
          startDate: oldStart,
          rulesJson: cRules,
          rulesHash: computeRulesHash({
            title: "Cron Eval Pact",
            stakeMode: "ez_mode",
            payoutRule: "low_miss_split",
            durationWeeks: 4,
            workoutsPerWeek: 2,
            penaltyCents: 1000,
            currency: "EUR",
            startDate: oldStart,
            rulesJson: cRules,
          }),
          inviteCode: "CRONTST1",
        })
        .returning();

      await db.insert(pactMembers).values([
        { pactId: cronPact.id, userId: aliceId, role: "creator", status: "active", targetWorkoutsPerWeek: 2, signedAt: new Date() },
        { pactId: cronPact.id, userId: charlieId, role: "member", status: "defaulted", targetWorkoutsPerWeek: 2, signedAt: new Date() },
      ]);

      // Verify application-layer retroactive freeze rejection (weekIndex: 0 when currentWeekIndex === 2)
      const retroAppRes = await apiFetch(`/api/pacts/${cronPact.id}/freezes`, {
        method: "POST",
        cookie: aliceCookie,
        json: { type: "vacation", weekIndex: 0 },
      });
      assert.equal(retroAppRes.status, 400);
      assert.equal(((await retroAppRes.json()) as { error: string }).error, "RETROACTIVE_FREEZE_FORBIDDEN");

      const runRes = await apiFetch("/api/cron/run", {
        method: "POST",
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      });
      assert.equal(runRes.status, 200);
      const runData = (await runRes.json()) as { ok: boolean; skipped: boolean; weeksFinalized: number };
      assert.equal(runData.ok, true);
      assert.equal(runData.skipped, false);
      assert.ok(runData.weeksFinalized >= 1);

      const aliceEvals = await db.select().from(weeklyEvaluations).where(and(eq(weeklyEvaluations.pactId, cronPact.id), eq(weeklyEvaluations.userId, aliceId)));
      const charlieEvals = await db.select().from(weeklyEvaluations).where(and(eq(weeklyEvaluations.pactId, cronPact.id), eq(weeklyEvaluations.userId, charlieId)));
      const charliePenalties = await db.select().from(ledgerEntries).where(and(eq(ledgerEntries.pactId, cronPact.id), eq(ledgerEntries.userId, charlieId)));
      assert.ok(aliceEvals.length >= 1, "Active member should be evaluated");
      assert.equal(charlieEvals.length, 0, "Defaulted member must NOT be evaluated");
      assert.equal(charliePenalties.length, 0, "Defaulted member must NOT receive penalties");
    });

    await check("Paddle webhook replay (>5m) rejected (401); valid signed tx creates invoice + 50% net commission; duplicate idempotent; refund claws back payable [K-08]", async () => {
      // Create a distinct buyer referred by Alice (simulating different IP so anti-self-referral allows)
      await db.insert(referralCodes).values({ userId: aliceId, code: "ALICEREF" });
      const [buyer] = await db
        .insert(users)
        .values({
          email: "buyer@otherdomain.de",
          normalizedEmail: "buyer@otherdomain.de",
          passwordHash: "not-used",
          displayName: "Dave Buyer",
          avatarInitials: "DB",
          referredByUserId: aliceId,
          referredByCode: "ALICEREF",
          stripeCardFingerprint: "fp_dave_unique",
        })
        .returning();

      const txId = "txn_e2e_001";
      const completedBody = JSON.stringify({
        event_type: "transaction.completed",
        data: {
          id: txId,
          currency_code: "EUR",
          custom_data: { lockdinUserId: buyer.id, tier: "solo" },
          details: { totals: { total: "1900", tax: "303", fee: "145" } },
          receipt_url: "https://paddle.com/receipt/txn_e2e_001",
        },
      });

      const nowSec = Math.floor(Date.now() / 1000);
      const staleTs = nowSec - 600; // 10 min old replay
      const staleSig = `ts=${staleTs};h1=${hmacSha256Hex(PADDLE_WEBHOOK_SECRET, `${staleTs}:${completedBody}`)}`;
      const replayRes = await apiFetch("/api/webhooks/mor", {
        method: "POST",
        headers: { "content-type": "application/json", "paddle-signature": staleSig },
        body: completedBody,
      });
      // NOTE: Route returns 401 INVALID_SIGNATURE on expired/invalid signature.
      assert.equal(replayRes.status, 401);

      const freshSig = `ts=${nowSec};h1=${hmacSha256Hex(PADDLE_WEBHOOK_SECRET, `${nowSec}:${completedBody}`)}`;
      const okRes = await apiFetch("/api/webhooks/mor", {
        method: "POST",
        headers: { "content-type": "application/json", "paddle-signature": freshSig },
        body: completedBody,
      });
      assert.equal(okRes.status, 200);

      // Duplicate delivery -> idempotent
      const dupRes = await apiFetch("/api/webhooks/mor", {
        method: "POST",
        headers: { "content-type": "application/json", "paddle-signature": freshSig },
        body: completedBody,
      });
      assert.equal(dupRes.status, 200);

      const invRows = await db.select().from(invoices).where(eq(invoices.externalId, txId));
      assert.equal(invRows.length, 1);
      assert.equal(invRows[0].netAmountCents, 1452);

      const commRows = await db.select().from(referralCommissions).where(eq(referralCommissions.invoiceId, invRows[0].id));
      assert.equal(commRows.length, 1);
      assert.equal(commRows[0].commissionCents, 726);
      assert.equal(commRows[0].status, "held");

      // Promote commission to "payable"
      await db
        .update(referralCommissions)
        .set({ status: "payable" })
        .where(eq(referralCommissions.id, commRows[0].id));

      // Refund webhook MUST claw back even "payable" commission -> "refunded"
      const refundBody = JSON.stringify({
        event_type: "transaction.refunded",
        data: { id: txId, transaction_id: txId, action: "refund" },
      });
      const refundSig = `ts=${nowSec};h1=${hmacSha256Hex(PADDLE_WEBHOOK_SECRET, `${nowSec}:${refundBody}`)}`;
      const refundRes = await apiFetch("/api/webhooks/mor", {
        method: "POST",
        headers: { "content-type": "application/json", "paddle-signature": refundSig },
        body: refundBody,
      });
      assert.equal(refundRes.status, 200);

      const [invAfter] = await db.select().from(invoices).where(eq(invoices.id, invRows[0].id)).limit(1);
      const [commAfter] = await db.select().from(referralCommissions).where(eq(referralCommissions.id, commRows[0].id)).limit(1);
      assert.equal(invAfter?.status, "refunded");
      assert.equal(commAfter?.status, "refunded");
      assert.ok(commAfter?.refundedAt);
    });

    await check("All legal & auth HTML pages return 200 with § 312k footer, and /widerruf cites § 356 Abs. 4 + Muster-Widerrufsformular", async () => {
      const pages = [
        "/login",
        "/register",
        "/forgot-password",
        "/impressum",
        "/datenschutz",
        "/agb",
        "/widerruf",
        "/cancel",
      ];

      for (const route of pages) {
        const res = await apiFetch(route, { headers: { cookie: "lockdin_locale=de" } });
        assert.equal(res.status, 200, `${route} returned ${res.status}`);
        const html = await res.text();
        assert.ok(
          html.includes("Verträge hier kündigen") || html.includes("Cancel contracts here"),
          `${route} missing § 312k footer link`
        );

        if (route === "/widerruf") {
          assert.ok(html.includes("§ 356 Abs. 4"), "/widerruf missing § 356 Abs. 4");
          assert.ok(html.includes("Muster-Widerrufsformular"), "/widerruf missing Muster-Widerrufsformular");
          // Verify § 356 Abs. 5 is ONLY referenced in a negation/disavowal (never as the applicable clause)
          const matches = [...html.matchAll(/§\s*356\s*Abs\.\s*5/g)];
          for (const m of matches) {
            const idx = m.index ?? 0;
            const before = html.slice(Math.max(0, idx - 25), idx).toLowerCase();
            assert.ok(
              before.includes("nicht") || before.includes("not ") || before.includes("keine") || before.includes("sinne von"),
              `/widerruf referenced § 356 Abs. 5 without disavowal: "...${html.slice(Math.max(0, idx - 40), idx + 30)}..."`
            );
          }
        }
      }
    });

    console.log(`\n========================================`);
    console.log(`E2E SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})`);
    console.log(`========================================`);

    if (failed > 0) {
      console.error("\nServer logs tail:\n", serverLogs.slice(-2000));
      process.exitCode = 1;
    }
  } finally {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          serverProc?.kill("SIGKILL");
          resolve();
        }, 5000);
        serverProc?.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (existsSync(STORAGE_DIR)) {
      rmSync(STORAGE_DIR, { recursive: true, force: true });
    }
    await pool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("E2E FATAL:", err);
  process.exit(1);
});
