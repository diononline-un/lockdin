import { spawnSync } from "node:child_process";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GROUP_PASS_MAX_GUESTS } from "@/app/api/_lib/http";
import type { FreezeRequest } from "@/db/schema";
import { isValidIanaTimezone, validateTimezoneChange } from "@/lib/auth";
import {
  assertProductionConfig,
  getEncryptionKey,
  validateProductionConfig,
} from "@/lib/config";
import { decryptSecret, encryptSecret, timingSafeCompare } from "@/lib/crypto";
import {
  assertSafeStorageKey,
  detectImageFormat,
  getHardenedMediaHeaders,
} from "@/lib/media-security";
import { sanitizeFreezeForViewer } from "@/lib/pact-loader";
import { validatePushEndpoint } from "@/lib/push";
import { getClientIp } from "@/lib/rate-limit";

const STRONG_ENC_KEY = "K9x!mP2vQ7rT4wZ8nB6cF1hJ5kL3sD0a";
const STRONG_CRON_SECRET = "CronSec_9f3A7b2E1d4C8h6K";

const SAVED_ENV = {
  TRUST_CLOUDFLARE: process.env.TRUST_CLOUDFLARE,
  TRUST_PROXY_FIRST_HOP: process.env.TRUST_PROXY_FIRST_HOP,
};

afterEach(() => {
  if (SAVED_ENV.TRUST_CLOUDFLARE === undefined) delete process.env.TRUST_CLOUDFLARE;
  else process.env.TRUST_CLOUDFLARE = SAVED_ENV.TRUST_CLOUDFLARE;

  if (SAVED_ENV.TRUST_PROXY_FIRST_HOP === undefined) delete process.env.TRUST_PROXY_FIRST_HOP;
  else process.env.TRUST_PROXY_FIRST_HOP = SAVED_ENV.TRUST_PROXY_FIRST_HOP;
});

function makeEnv(overrides: Partial<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  return {
    APP_MODE: "selfhosted",
    DATABASE_URL: "postgres://lockdin:strongpass@db.internal:5432/lockdin",
    ENCRYPTION_KEY: STRONG_ENC_KEY,
    CRON_SECRET: STRONG_CRON_SECRET,
    ...overrides,
    NODE_ENV: overrides.NODE_ENV ?? "production",
  };
}

function makeHostedEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return makeEnv({
    APP_MODE: "hosted",
    APP_URL: "https://lockdin.example",
    MOCK_STRIPE: "false",
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: "re_live_123456",
    SMS_PROVIDER: "twilio",
    TWILIO_ACCOUNT_SID: "AC1234567890",
    TWILIO_AUTH_TOKEN: "twilio_auth_secret",
    TWILIO_FROM_NUMBER: "+491701234567",
    MOR_PROVIDER: "paddle",
    PADDLE_API_KEY: "pdl_live_secret_123",
    PADDLE_WEBHOOK_SECRET: "pdl_whsec_123",
    PADDLE_SOLO_PRICE_ID: "pri_solo_123",
    PADDLE_GROUP_PRICE_ID: "pri_group_123",
    LEGAL_COMPANY_NAME: "LOCKDIN GmbH",
    LEGAL_ADDRESS: "Musterstraße 1, 10115 Berlin",
    LEGAL_EMAIL: "legal@lockdin.example",
    ...overrides,
  });
}

describe("Production config fail-fast [K-06 / RT-K05 / NEW-M06 / NEW-M04]", () => {
  it("rejects missing, short, default, and low-entropy keys in production (>=10 / >=8 unique chars)", () => {
    expect(validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "" })).ok).toBe(false);
    expect(validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "weak" })).ok).toBe(false);
    expect(validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "a".repeat(40) })).ok).toBe(false);
    // 9 unique chars -> rejected (< 10)
    expect(validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "abcdefghi".repeat(4) })).ok).toBe(false);
    // 10 unique chars -> accepted
    expect(validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "abcdefghij".repeat(4) })).ok).toBe(true);
    expect(
      validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "lockdin-dev-only-insecure-key-32b" })).ok
    ).toBe(false);
    expect(
      validateProductionConfig(makeEnv({ ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef" })).ok
    ).toBe(false);

    expect(validateProductionConfig(makeEnv({ CRON_SECRET: "" })).ok).toBe(false);
    expect(validateProductionConfig(makeEnv({ CRON_SECRET: "short" })).ok).toBe(false);
    // 7 unique chars -> rejected (< 8)
    expect(validateProductionConfig(makeEnv({ CRON_SECRET: "abcdefg".repeat(3) })).ok).toBe(false);
    // 8 unique chars -> accepted
    expect(validateProductionConfig(makeEnv({ CRON_SECRET: "abcdefgh".repeat(3) })).ok).toBe(true);
    expect(validateProductionConfig(makeEnv({ CRON_SECRET: "dev-cron-secret" })).ok).toBe(false);
    expect(
      validateProductionConfig(makeEnv({ CRON_SECRET: "lockdin-change-this-cron-secret" })).ok
    ).toBe(false);
  });

  it("rejects missing DATABASE_URL, mock/typo providers, missing creds, LIM without Stripe, Strava without subscription ID, and Lemon Squeezy", () => {
    expect(validateProductionConfig(makeEnv({ DATABASE_URL: "" })).ok).toBe(false);

    const mockHosted = validateProductionConfig(
      makeEnv({
        APP_MODE: "hosted",
        APP_URL: "http://lockdin.example",
        MOCK_STRIPE: "true",
        EMAIL_PROVIDER: "mock",
        SMS_PROVIDER: "mock",
        MOR_PROVIDER: "mock",
      })
    );
    expect(mockHosted.ok).toBe(false);
    expect(mockHosted.errors.join(" ")).toContain("APP_URL");
    expect(mockHosted.errors.join(" ")).toContain("MOCK_STRIPE");
    expect(mockHosted.errors.join(" ")).toContain("EMAIL_PROVIDER");
    expect(mockHosted.errors.join(" ")).toContain("SMS_PROVIDER");
    expect(mockHosted.errors.join(" ")).toContain("MOR_PROVIDER");
    expect(mockHosted.errors.join(" ")).toContain("LEGAL_COMPANY_NAME");

    // Typo provider values rejected strictly
    expect(
      validateProductionConfig(makeHostedEnv({ EMAIL_PROVIDER: "smpt" })).errors.join(" ")
    ).toContain("EMAIL_PROVIDER");
    expect(
      validateProductionConfig(makeHostedEnv({ SMS_PROVIDER: "twillo" })).errors.join(" ")
    ).toContain("SMS_PROVIDER");

    // Missing provider credentials rejected
    expect(
      validateProductionConfig(makeHostedEnv({ EMAIL_PROVIDER: "smtp", SMTP_HOST: "" })).errors.join(" ")
    ).toContain("SMTP_HOST");
    expect(
      validateProductionConfig(makeHostedEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: "" })).errors.join(" ")
    ).toContain("RESEND_API_KEY");
    expect(
      validateProductionConfig(makeHostedEnv({ SMS_PROVIDER: "twilio", TWILIO_FROM_NUMBER: "" })).errors.join(" ")
    ).toContain("TWILIO_FROM_NUMBER");
    expect(
      validateProductionConfig(makeHostedEnv({ SMS_PROVIDER: "seven", SEVEN_API_KEY: "" })).errors.join(" ")
    ).toContain("SEVEN_API_KEY");

    // Missing Paddle price IDs rejected
    expect(
      validateProductionConfig(makeHostedEnv({ PADDLE_SOLO_PRICE_ID: "", PADDLE_GROUP_PRICE_ID: "" })).errors.join(" ")
    ).toContain("PADDLE_SOLO_PRICE_ID");

    // ENABLE_LIM_P2P_POTS=true requires live ESCROW_PROVIDER credentials even with MOR_PROVIDER=paddle
    expect(
      validateProductionConfig(
        makeHostedEnv({
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "stripe",
          STRIPE_SECRET_KEY: "",
          STRIPE_WEBHOOK_SECRET: "",
        })
      ).errors.join(" ")
    ).toContain("ENABLE_LIM_P2P_POTS");

    // NEW-M04: STRAVA_CLIENT_ID requires STRAVA_WEBHOOK_SUBSCRIPTION_ID in hosted prod
    expect(
      validateProductionConfig(
        makeHostedEnv({ STRAVA_CLIENT_ID: "12345", STRAVA_WEBHOOK_SUBSCRIPTION_ID: "" })
      ).errors.join(" ")
    ).toContain("STRAVA_WEBHOOK_SUBSCRIPTION_ID");

    const lsDev = validateProductionConfig({
      NODE_ENV: "development",
      MOR_PROVIDER: "lemonsqueezy",
    });
    expect(lsDev.ok).toBe(false);
    expect(lsDev.errors.join(" ")).toContain("lemonsqueezy");
  });

  it("accepts strong selfhosted and real hosted production configs", () => {
    expect(validateProductionConfig(makeEnv({})).ok).toBe(true);
    expect(validateProductionConfig(makeHostedEnv()).ok).toBe(true);
    expect(
      validateProductionConfig(
        makeHostedEnv({
          APP_MODE: "HOSTED",
          EMAIL_PROVIDER: "smtp",
          SMTP_HOST: "smtp.example.org",
          SMS_PROVIDER: "seven",
          SEVEN_API_KEY: "seven_live_key",
          ENABLE_LIM_P2P_POTS: "true",
          ESCROW_PROVIDER: "stripe",
          STRIPE_SECRET_KEY: "sk_live_123",
          STRIPE_WEBHOOK_SECRET: "whsec_123",
          STRAVA_CLIENT_ID: "12345",
          STRAVA_WEBHOOK_SUBSCRIPTION_ID: "98765",
        })
      ).ok
    ).toBe(true);
  });

  it("enforces assertProductionConfig except during build phase, and refuses weak getEncryptionKey", () => {
    expect(() => assertProductionConfig(makeEnv({ ENCRYPTION_KEY: "weak" }))).toThrow();
    expect(() =>
      assertProductionConfig(
        makeEnv({ ENCRYPTION_KEY: "weak", NEXT_PHASE: "phase-production-build" })
      )
    ).not.toThrow();

    expect(() => getEncryptionKey(makeEnv({ ENCRYPTION_KEY: "weak" }))).toThrow();
    expect(getEncryptionKey(makeEnv({}))).toBe(STRONG_ENC_KEY);
  });

  it("scripts/entrypoint.sh exits 1 on weak keys, uppercase APP_MODE=HOSTED, typo providers, and missing hosted creds [K-06 / RT-K05 / NEW-M06 / NEW-M04]", () => {
    const scriptPath = path.resolve(process.cwd(), "scripts/entrypoint.sh");
    const baseHostedShEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      DATABASE_URL: "postgres://lockdin:strongpass@db:5432/lockdin",
      APP_MODE: "hosted",
      APP_URL: "https://lockdin.example",
      ENCRYPTION_KEY: STRONG_ENC_KEY,
      CRON_SECRET: STRONG_CRON_SECRET,
      MOCK_STRIPE: "false",
      EMAIL_PROVIDER: "smtp",
      SMTP_HOST: "smtp.example.org",
      SMS_PROVIDER: "twilio",
      TWILIO_ACCOUNT_SID: "AC123",
      TWILIO_AUTH_TOKEN: "auth_tok",
      TWILIO_FROM_NUMBER: "+491701234567",
      MOR_PROVIDER: "paddle",
      PADDLE_API_KEY: "pdl_key",
      PADDLE_WEBHOOK_SECRET: "pdl_whsec",
      PADDLE_SOLO_PRICE_ID: "pri_solo",
      PADDLE_GROUP_PRICE_ID: "pri_group",
      LEGAL_COMPANY_NAME: "LOCKDIN GmbH",
      LEGAL_ADDRESS: "Musterstraße 1, 10115 Berlin",
      LEGAL_EMAIL: "legal@lockdin.example",
    };

    const runEntrypointFail = (overrides: Partial<NodeJS.ProcessEnv>, expectedSubstr: string) => {
      const res = spawnSync("sh", [scriptPath], {
        env: { ...baseHostedShEnv, ...overrides },
        encoding: "utf8",
      });
      expect(res.status, expectedSubstr).toBe(1);
      expect(res.stderr, expectedSubstr).toContain(expectedSubstr);
    };

    runEntrypointFail({ DATABASE_URL: "" }, "DATABASE_URL");
    runEntrypointFail({ ENCRYPTION_KEY: "weak" }, "ENCRYPTION_KEY");
    runEntrypointFail({ ENCRYPTION_KEY: "abcdefghi".repeat(4) }, "ENCRYPTION_KEY");
    runEntrypointFail({ CRON_SECRET: "abcdefg".repeat(3) }, "CRON_SECRET");
    // Uppercase APP_MODE=HOSTED must not bypass hosted checks
    runEntrypointFail({ APP_MODE: "HOSTED", MOCK_STRIPE: "true" }, "MOCK_STRIPE");
    runEntrypointFail({ APP_MODE: "HOSTED", APP_URL: "http://lockdin.example" }, "APP_URL");
    runEntrypointFail({ EMAIL_PROVIDER: "smpt" }, "EMAIL_PROVIDER");
    runEntrypointFail({ EMAIL_PROVIDER: "smtp", SMTP_HOST: "" }, "SMTP_HOST");
    runEntrypointFail({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: "" }, "RESEND_API_KEY");
    runEntrypointFail({ SMS_PROVIDER: "twillo" }, "SMS_PROVIDER");
    runEntrypointFail({ SMS_PROVIDER: "seven", SEVEN_API_KEY: "" }, "SEVEN_API_KEY");
    runEntrypointFail({ PADDLE_SOLO_PRICE_ID: "" }, "PADDLE_SOLO_PRICE_ID");
    runEntrypointFail(
      { ENABLE_LIM_P2P_POTS: "true", ESCROW_PROVIDER: "stripe" },
      "STRIPE_SECRET_KEY"
    );
    runEntrypointFail({ STRAVA_CLIENT_ID: "12345" }, "STRAVA_WEBHOOK_SUBSCRIPTION_ID");
    runEntrypointFail({ LEGAL_EMAIL: "" }, "LEGAL_EMAIL");
  });
});

describe("Web Push SSRF allowlist [M-01]", () => {
  it("accepts approved HTTPS push provider endpoints", () => {
    const allowed = [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://android.googleapis.com/gcm/send/xyz",
      "https://updates.push.services.mozilla.com/wpush/v2/tok",
      "https://web.push.apple.com/QAbc123",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ];
    for (const url of allowed) {
      expect(validatePushEndpoint(url), url).toEqual({ ok: true });
    }
  });

  it("rejects HTTP, localhost, private/metadata IPs, custom ports, credentials, and unknown domains", () => {
    const blocked = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://localhost/push",
      "https://127.0.0.1/push",
      "https://169.254.169.254/latest/meta-data",
      "http://169.254.169.254/latest/meta-data",
      "https://10.0.0.1/push",
      "https://[::1]/push",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://evil.example/push",
      "https://fcm.googleapis.com.evil.example/push",
      "https://metadata.internal/push",
      "not-a-url",
    ];
    for (const url of blocked) {
      expect(validatePushEndpoint(url).ok, url).toBe(false);
    }
  });
});

describe("Client IP trust gates [H-06]", () => {
  it("ignores cf-connecting-ip and forwarded headers unless explicitly enabled", () => {
    const req = new Request("https://lockdin.app/api/auth/login", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "x-real-ip": "198.51.100.5",
        "x-forwarded-for": "192.0.2.1, 10.0.0.1",
      },
    });

    delete process.env.TRUST_CLOUDFLARE;
    delete process.env.TRUST_PROXY_FIRST_HOP;
    expect(getClientIp(req)).toBe("local");

    process.env.TRUST_CLOUDFLARE = "false";
    expect(getClientIp(req)).toBe("local");

    process.env.TRUST_PROXY_FIRST_HOP = "true";
    expect(getClientIp(req)).toBe("198.51.100.5");

    process.env.TRUST_CLOUDFLARE = "true";
    expect(getClientIp(req)).toBe("203.0.113.10");

    const injectedReq = new Request("https://lockdin.app/api/auth/login", {
      headers: { "cf-connecting-ip": "1.2.3.4; DROP TABLE users" },
    });
    expect(getClientIp(injectedReq)).toBe("local");
  });
});

describe("Timezone-hopping lock & cooldown [H-02]", () => {
  it("rejects invalid IANA zones, active-pact changes, and <30d cooldown; allows after 30d", () => {
    const now = new Date("2026-12-26T00:00:00Z");
    const user = {
      timezone: "Europe/Berlin",
      timezoneChangedAt: new Date("2026-12-10T00:00:00Z"),
    };

    expect(isValidIanaTimezone("Mars/Olympus")).toBe(false);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);

    expect(validateTimezoneChange(user, "Mars/Olympus", false, now)).toMatchObject({
      ok: false,
      code: "TIMEZONE_INVALID",
    });
    expect(validateTimezoneChange(user, "Europe/Berlin", true, now)).toEqual({
      ok: true,
      unchanged: true,
    });
    expect(validateTimezoneChange(user, "America/New_York", true, now)).toMatchObject({
      ok: false,
      code: "TIMEZONE_LOCKED_ACTIVE_PACT",
    });
    expect(validateTimezoneChange(user, "America/New_York", false, now)).toMatchObject({
      ok: false,
      code: "TIMEZONE_COOLDOWN_30D",
    });

    const olderUser = {
      timezone: "Europe/Berlin",
      timezoneChangedAt: new Date("2026-11-20T00:00:00Z"),
    };
    expect(validateTimezoneChange(olderUser, "America/New_York", false, now)).toEqual({
      ok: true,
      unchanged: false,
    });
  });
});

describe("Art. 9 GDPR freeze indistinguishability [H-03]", () => {
  it("produces 100% byte-identical DTOs for flex and sick_credit when viewed by a peer", () => {
    const createdAt = new Date("2026-12-26T06:00:00.000Z");
    const baseFreeze: FreezeRequest = {
      id: "fr-same-id",
      pactId: "p-1",
      userId: "alice",
      type: "flex",
      weekIndex: 2,
      durationWeeks: 1,
      reason: "FLEX",
      status: "approved",
      resolvedAt: createdAt,
      createdAt,
    };
    const sickFreeze: FreezeRequest = {
      ...baseFreeze,
      type: "sick_credit",
      reason: "PAUSE",
    };

    const peerFlex = sanitizeFreezeForViewer(baseFreeze, "charlie");
    const peerSick = sanitizeFreezeForViewer(sickFreeze, "charlie");

    expect(JSON.stringify(peerFlex)).toBe(JSON.stringify(peerSick));
    expect(peerFlex).toMatchObject({
      type: "pause",
      displayType: "pause",
      reason: "PAUSE / FLEX",
      isOwn: false,
    });

    // Owner still sees their own distinct record
    expect(sanitizeFreezeForViewer(baseFreeze, "alice").type).toBe("flex");
    expect(sanitizeFreezeForViewer(sickFreeze, "alice").type).toBe("sick_credit");

    // Medical hold reason is also masked for peers
    const medical: FreezeRequest = { ...baseFreeze, type: "medical_hold", reason: "Knee surgery" };
    expect(sanitizeFreezeForViewer(medical, "charlie").reason).toBe("Approved Pause");
  });
});

describe("Storage path traversal, hardened media headers & magic bytes [M-01]", () => {
  it("blocks traversal, leading slash, null bytes, backslashes, and encoded traversal", () => {
    expect(
      assertSafeStorageKey("workouts/550e8400-e29b-41d4-a716-446655440000/550e8400-e29b-41d4-a716-446655440001/550e8400-e29b-41d4-a716-446655440002.webp")
    ).toContain("workouts/");

    const badKeys = [
      "",
      "../etc/passwd",
      "workouts/../secret.webp",
      "/etc/passwd",
      "workouts/a\\b.webp",
      "workouts/a\0b.webp",
      "workouts/%2e%2e/secret.webp",
      "workouts/%2fsecret.webp",
      "workouts/%5csecret.webp",
      "workouts/./file.webp",
    ];
    for (const key of badKeys) {
      expect(() => assertSafeStorageKey(key), key).toThrow();
    }
  });

  it("emits hardened CSP, nosniff, and no-store media headers", () => {
    const headers = getHardenedMediaHeaders("image/webp", 1234);
    expect(headers["Content-Type"]).toBe("image/webp");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Security-Policy"]).toBe("default-src 'none'; sandbox");
    expect(headers["Cache-Control"]).toContain("no-store");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    expect(headers["Content-Length"]).toBe("1234");
  });

  it("detects valid image magic bytes and rejects disguised SVG/HTML payloads", () => {
    expect(detectImageFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("jpeg");
    expect(detectImageFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("png");
    expect(detectImageFormat(Buffer.from("RIFF1234WEBPxxxx"))).toBe("webp");
    expect(detectImageFormat(Buffer.from("<svg onload=alert(1)></svg>"))).toBeNull();
    expect(detectImageFormat(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
  });
});

describe("Crypto & Group Pass constants [H-08]", () => {
  it("keeps GROUP_PASS_MAX_GUESTS at 8, timingSafeCompare safe across lengths, and AES-256-GCM tamper-evident", () => {
    expect(GROUP_PASS_MAX_GUESTS).toBe(8);
    expect(timingSafeCompare("secret-token", "secret-token")).toBe(true);
    expect(timingSafeCompare("short", "much-longer-value")).toBe(false);

    const encrypted = encryptSecret("strava-refresh-token-123", STRONG_ENC_KEY);
    expect(decryptSecret(encrypted, STRONG_ENC_KEY)).toBe("strava-refresh-token-123");
    expect(() => decryptSecret(encrypted, "DifferentStrongKey_99999999999999")).toThrow();
  });
});
