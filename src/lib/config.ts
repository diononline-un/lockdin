export type AppMode = "selfhosted" | "hosted";
export type MorProvider = "mock" | "paddle" | "stripe_managed";
export type EscrowProviderId = "mangopay" | "lemonway" | "stripe" | "mock";
export type MangopayEnv = "sandbox" | "production";
export type SmsProvider = "mock" | "twilio" | "seven";
export type EmailProvider = "mock" | "smtp" | "resend";
export type StorageDriver = "local" | "s3";

/**
 * EU Locked-In Mode (LIM) strictly settles in EUR integer cents.
 */
export const ALLOWED_CURRENCIES = ["EUR"] as const;
export type AllowedCurrency = (typeof ALLOWED_CURRENCIES)[number];

/**
 * EZ-Mode supports non-zero-decimal European/major currencies for P2P tracking only.
 * Zero-decimal currencies (e.g., JPY, KRW) are intentionally excluded so minor units are always /100.
 */
export const EZ_CURRENCIES = ["EUR", "USD", "GBP", "CHF"] as const;
export type EzCurrency = (typeof EZ_CURRENCIES)[number];

export const UNCONFIGURED_LEGAL_LABEL = "Not configured (Self-Hosted)";

const DEV_ONLY_FALLBACK_ENCRYPTION_KEY = "lockdin-dev-only-insecure-key-32b";

const WEAK_ENCRYPTION_PREFIXES = [
  "0123456789abcdef",
  "lockdin-dev",
  "change-me",
  "changeme",
  "dev-encryption",
  "replace-with",
  "your-encryption-key",
  "test-encryption",
  "example",
] as const;

const WEAK_CRON_VALUES = new Set([
  "lockdin-change-this-cron-secret",
  "dev-cron-secret",
  "test-cron-secret",
  "cron-secret",
  "change-me",
  "changeme",
]);

const WEAK_CRON_PREFIXES = [
  "change-me",
  "changeme",
  "replace-with",
  "lockdin-dev",
  "dev-cron",
  "test-cron",
  "your-cron",
  "your-cron-secret",
  "your-encryption-key",
  "example",
] as const;

export interface LegalConfig {
  companyName: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  vatId: string | null;
  registry: string | null;
  representative: string | null;
  dsaEmail: string | null;
  isConfigured: boolean;
  fallbackLabel: string;
}

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  isBuildPhase: boolean;
  appMode: AppMode;
  appUrl: string;
  appPort: number;
  databaseUrl: string;
  encryptionKey: string;
  cronSecret: string;
  enableInternalCron: boolean;
  cronIntervalSeconds: number;
  trustCloudflare: boolean;
  trustProxyFirstHop: boolean;
  /** Regulatory gate: EU/DE P2P money pots disabled by default until BaFin/ZAG clearance. */
  enableLimP2pPots: boolean;
  /** Feature gate: Commitment Cashback Pass (IRON/TITANIUM/OBSIDIAN) disabled by default. */
  enableCommitmentCashbackPass: boolean;
  /** Regulatory gate: public Wall of Shame photos disabled by default (stats only). */
  enablePublicShamePhotos: boolean;
  storageDriver: StorageDriver;
  storageLocalDir: string;
  s3: {
    endpoint: string | null;
    region: string;
    bucket: string | null;
    accessKeyId: string | null;
    secretAccessKey: string | null;
  };
  morProvider: MorProvider;
  paddle: {
    apiKey: string | null;
    webhookSecret: string | null;
    soloPriceId: string | null;
    groupPriceId: string | null;
  };
  mockStripe: boolean;
  stripe: {
    secretKey: string | null;
    publishableKey: string | null;
    webhookSecret: string | null;
    soloPassPriceEurCents: number;
    groupPassPriceEurCents: number;
  };
  /** Server-side LIM service fee percentage, strictly clamped to 0..25 integer. Never client-supplied. */
  platformLimFeePct: number;
  /** Server-side fixed Commitment Pass service fee in integer cents, strictly clamped 1000..3900. */
  commitmentPassServiceFeeCents: number;
  escrowProvider: EscrowProviderId;
  mangopay: {
    env: MangopayEnv;
    clientId: string | null;
    apiKey: string | null;
    webhookSecret: string | null;
    feesWalletId: string | null;
  };
  lemonway: {
    apiUrl: string | null;
    apiKey: string | null;
    accountId: string | null;
    webhookSecret: string | null;
  };
  emailProvider: EmailProvider;
  emailFrom: string;
  smtp: {
    host: string | null;
    port: number;
    user: string | null;
    pass: string | null;
    secure: boolean;
  };
  resendApiKey: string | null;
  smsProvider: SmsProvider;
  sms: {
    senderId: string;
    allowedPrefixes: string[];
    dailyGlobalLimit: number;
    twilioAccountSid: string | null;
    twilioAuthToken: string | null;
    twilioFromNumber: string | null;
    sevenApiKey: string | null;
  };
  strava: {
    clientId: string | null;
    clientSecret: string | null;
    webhookVerifyToken: string | null;
    webhookSubscriptionId: string | null;
  };
  vapid: {
    publicKey: string | null;
    privateKey: string | null;
    subject: string;
  };
  legal: LegalConfig;
}

function trimOrNull(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseIntClamped(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const trimmed = trimOrNull(value);
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function parseAppMode(raw: string | undefined): AppMode {
  return trimOrNull(raw)?.toLowerCase() === "hosted" ? "hosted" : "selfhosted";
}

function parseMorProvider(raw: string | undefined): MorProvider {
  const normalized = trimOrNull(raw)?.toLowerCase();
  if (normalized === "paddle") return "paddle";
  if (normalized === "stripe_managed") return "stripe_managed";
  return "mock";
}

function parseEscrowProvider(raw: string | undefined): EscrowProviderId {
  const normalized = trimOrNull(raw)?.toLowerCase();
  if (normalized === "mangopay") return "mangopay";
  if (normalized === "lemonway") return "lemonway";
  if (normalized === "stripe") return "stripe";
  return "mock";
}

function parseMangopayEnv(raw: string | undefined): MangopayEnv {
  return trimOrNull(raw)?.toLowerCase() === "production" ? "production" : "sandbox";
}

function parseSmsProvider(raw: string | undefined): SmsProvider {
  const normalized = trimOrNull(raw)?.toLowerCase();
  if (normalized === "twilio") return "twilio";
  if (normalized === "seven") return "seven";
  return "mock";
}

function parseEmailProvider(raw: string | undefined): EmailProvider {
  const normalized = trimOrNull(raw)?.toLowerCase();
  if (normalized === "smtp") return "smtp";
  if (normalized === "resend") return "resend";
  return "mock";
}

function parseStorageDriver(raw: string | undefined): StorageDriver {
  return trimOrNull(raw)?.toLowerCase() === "s3" ? "s3" : "local";
}

function hasLowEntropy(value: string, minUniqueChars: number): boolean {
  return new Set(value).size < minUniqueChars;
}

function isWeakEncryptionKey(value: string): boolean {
  const lower = value.toLowerCase();
  if (lower.length < 32) return true;
  if (hasLowEntropy(lower, 10)) return true;
  if (/^0+$/.test(lower)) return true;
  return WEAK_ENCRYPTION_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function isWeakCronSecret(value: string): boolean {
  const lower = value.toLowerCase();
  if (lower.length < 16) return true;
  if (hasLowEntropy(lower, 8)) return true;
  if (WEAK_CRON_VALUES.has(lower)) return true;
  return WEAK_CRON_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function isWeakWebhookSecret(value: string): boolean {
  return value.length < 16 || hasLowEntropy(value.toLowerCase(), 8);
}

function isPrivateOrLoopbackHostname(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  // IPv6 literal check (loopback, unspecified, link-local, ULA, IPv4-mapped)
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "0:0:0:0:0:0:0:0") {
      return true;
    }
    if (
      host.startsWith("fe80:") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates that an external API base URL uses HTTPS (case-insensitive), carries no embedded
 * credentials, and does not target localhost, loopback, link-local, or private IP ranges.
 */
export function isSafeHttpsExternalUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrLoopbackHostname(parsed.hostname)) return false;
  return true;
}

/**
 * Formats an optional legal metadata field for UI display without blank placeholders.
 */
export function formatLegalValue(value: string | null | undefined): string {
  const trimmed = trimOrNull(value ?? undefined);
  return trimmed ?? UNCONFIGURED_LEGAL_LABEL;
}

/**
 * Dynamically builds application configuration from the supplied environment (defaults to `process.env`)
 * so unit/integration tests can safely mutate env vars without stale module caches.
 */
export function getConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const isProduction = nodeEnv === "production";
  const isBuildPhase = env.NEXT_PHASE === "phase-production-build";
  const appMode = parseAppMode(env.APP_MODE);

  const companyName = trimOrNull(env.LEGAL_COMPANY_NAME);
  const address = trimOrNull(env.LEGAL_ADDRESS);
  const email = trimOrNull(env.LEGAL_EMAIL);
  const phone = trimOrNull(env.LEGAL_PHONE);
  const vatId = trimOrNull(env.LEGAL_VAT_ID);
  const registry = trimOrNull(env.LEGAL_REGISTRY);
  const representative = trimOrNull(env.LEGAL_REPRESENTATIVE);
  const dsaEmail = trimOrNull(env.LEGAL_DSA_EMAIL);

  const allowedPrefixes = (trimOrNull(env.SMS_ALLOWED_PREFIXES) ?? "+49,+43,+41,+33,+34")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.startsWith("+") && p.length >= 2);

  return {
    nodeEnv,
    isProduction,
    isBuildPhase,
    appMode,
    appUrl: trimOrNull(env.APP_URL) ?? "http://localhost:3000",
    appPort: parseIntClamped(env.APP_PORT ?? env.PORT, 3000, 1, 65535),
    databaseUrl:
      trimOrNull(env.DATABASE_URL) ??
      (isProduction ? "" : "postgres://lockdin:lockdin_dev_pass@127.0.0.1:5432/lockdin"),
    encryptionKey: trimOrNull(env.ENCRYPTION_KEY) ?? "",
    cronSecret: trimOrNull(env.CRON_SECRET) ?? "",
    enableInternalCron: env.ENABLE_INTERNAL_CRON === "true",
    cronIntervalSeconds: parseIntClamped(env.CRON_INTERVAL_SECONDS, 1800, 60, 86400),
    trustCloudflare: env.TRUST_CLOUDFLARE === "true",
    trustProxyFirstHop: env.TRUST_PROXY_FIRST_HOP === "true",
    enableLimP2pPots: env.ENABLE_LIM_P2P_POTS === "true",
    enableCommitmentCashbackPass: env.ENABLE_COMMITMENT_CASHBACK_PASS === "true",
    enablePublicShamePhotos: env.ENABLE_PUBLIC_SHAME_PHOTOS === "true",
    storageDriver: parseStorageDriver(env.STORAGE_DRIVER),
    storageLocalDir: trimOrNull(env.STORAGE_LOCAL_DIR) ?? "./uploads",
    s3: {
      endpoint: trimOrNull(env.S3_ENDPOINT),
      region: trimOrNull(env.S3_REGION) ?? "eu-central-1",
      bucket: trimOrNull(env.S3_BUCKET),
      accessKeyId: trimOrNull(env.S3_ACCESS_KEY_ID),
      secretAccessKey: trimOrNull(env.S3_SECRET_ACCESS_KEY),
    },
    morProvider: parseMorProvider(env.MOR_PROVIDER),
    paddle: {
      apiKey: trimOrNull(env.PADDLE_API_KEY),
      webhookSecret: trimOrNull(env.PADDLE_WEBHOOK_SECRET),
      soloPriceId: trimOrNull(env.PADDLE_SOLO_PRICE_ID),
      groupPriceId: trimOrNull(env.PADDLE_GROUP_PRICE_ID),
    },
    mockStripe: env.MOCK_STRIPE === "true",
    stripe: {
      secretKey: trimOrNull(env.STRIPE_SECRET_KEY),
      publishableKey: trimOrNull(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY),
      webhookSecret: trimOrNull(env.STRIPE_WEBHOOK_SECRET),
      soloPassPriceEurCents: parseIntClamped(
        env.STRIPE_SOLO_PASS_PRICE_EUR_CENTS,
        1900,
        100,
        100000
      ),
      groupPassPriceEurCents: parseIntClamped(
        env.STRIPE_GROUP_PASS_PRICE_EUR_CENTS,
        3900,
        100,
        200000
      ),
    },
    platformLimFeePct: parseIntClamped(env.PLATFORM_LIM_FEE_PCT, 10, 0, 25),
    commitmentPassServiceFeeCents: parseIntClamped(
      env.COMMITMENT_PASS_SERVICE_FEE_CENTS,
      1900,
      1000,
      3900
    ),
    escrowProvider: parseEscrowProvider(env.ESCROW_PROVIDER),
    mangopay: {
      env: parseMangopayEnv(env.MANGOPAY_ENV),
      clientId: trimOrNull(env.MANGOPAY_CLIENT_ID),
      apiKey: trimOrNull(env.MANGOPAY_API_KEY),
      webhookSecret: trimOrNull(env.MANGOPAY_WEBHOOK_SECRET),
      feesWalletId: trimOrNull(env.MANGOPAY_FEES_WALLET_ID),
    },
    lemonway: {
      apiUrl: trimOrNull(env.LEMONWAY_API_URL),
      apiKey: trimOrNull(env.LEMONWAY_API_KEY),
      accountId: trimOrNull(env.LEMONWAY_ACCOUNT_ID),
      webhookSecret: trimOrNull(env.LEMONWAY_WEBHOOK_SECRET),
    },
    emailProvider: parseEmailProvider(env.EMAIL_PROVIDER),
    emailFrom: trimOrNull(env.EMAIL_FROM) ?? "LOCKDIN <noreply@lockdin.app>",
    smtp: {
      host: trimOrNull(env.SMTP_HOST),
      port: parseIntClamped(env.SMTP_PORT, 587, 1, 65535),
      user: trimOrNull(env.SMTP_USER),
      pass: trimOrNull(env.SMTP_PASS),
      secure: env.SMTP_SECURE === "true",
    },
    resendApiKey: trimOrNull(env.RESEND_API_KEY),
    smsProvider: parseSmsProvider(env.SMS_PROVIDER),
    sms: {
      senderId: trimOrNull(env.SMS_SENDER_ID) ?? "LOCKDIN",
      allowedPrefixes: allowedPrefixes.length > 0 ? allowedPrefixes : ["+49"],
      dailyGlobalLimit: parseIntClamped(env.SMS_DAILY_GLOBAL_LIMIT, 500, 1, 100000),
      twilioAccountSid: trimOrNull(env.TWILIO_ACCOUNT_SID),
      twilioAuthToken: trimOrNull(env.TWILIO_AUTH_TOKEN),
      twilioFromNumber: trimOrNull(env.TWILIO_FROM_NUMBER),
      sevenApiKey: trimOrNull(env.SEVEN_API_KEY),
    },
    strava: {
      clientId: trimOrNull(env.STRAVA_CLIENT_ID),
      clientSecret: trimOrNull(env.STRAVA_CLIENT_SECRET),
      webhookVerifyToken: trimOrNull(env.STRAVA_WEBHOOK_VERIFY_TOKEN),
      webhookSubscriptionId: trimOrNull(env.STRAVA_WEBHOOK_SUBSCRIPTION_ID),
    },
    vapid: {
      publicKey: trimOrNull(env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      privateKey: trimOrNull(env.VAPID_PRIVATE_KEY),
      subject: trimOrNull(env.VAPID_SUBJECT) ?? "mailto:support@lockdin.app",
    },
    legal: {
      companyName,
      address,
      email,
      phone,
      vatId,
      registry,
      representative,
      dsaEmail,
      isConfigured: Boolean(companyName && address && email),
      fallbackLabel: UNCONFIGURED_LEGAL_LABEL,
    },
  };
}

/**
 * Validates security, financial, and provider invariants for production runtime.
 * There is intentionally NO runtime bypass flag (only `NEXT_PHASE=phase-production-build`
 * skips enforcement inside `assertProductionConfig()`).
 */
export function validateProductionConfig(
  env: NodeJS.ProcessEnv = process.env
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const rawMor = trimOrNull(env.MOR_PROVIDER)?.toLowerCase();

  // Lemon Squeezy is explicitly disallowed as MoR across all environments.
  if (rawMor && rawMor !== "mock" && rawMor !== "paddle" && rawMor !== "stripe_managed") {
    errors.push(
      `MOR_PROVIDER="${rawMor}" is unsupported. Allowed values: mock, paddle, stripe_managed.`
    );
  }

  if (env.NODE_ENV !== "production") {
    return { ok: errors.length === 0, errors };
  }

  const databaseUrl = trimOrNull(env.DATABASE_URL);
  if (!databaseUrl) {
    errors.push("DATABASE_URL must be set in production.");
  }

  const encryptionKey = trimOrNull(env.ENCRYPTION_KEY);
  if (!encryptionKey) {
    errors.push("ENCRYPTION_KEY must be set in production.");
  } else if (encryptionKey.length < 32) {
    errors.push("ENCRYPTION_KEY must be at least 32 characters in production.");
  } else if (isWeakEncryptionKey(encryptionKey)) {
    errors.push("ENCRYPTION_KEY uses a weak, repeated, or known-default value in production.");
  }

  const cronSecret = trimOrNull(env.CRON_SECRET);
  if (!cronSecret) {
    errors.push("CRON_SECRET must be set in production.");
  } else if (cronSecret.length < 16) {
    errors.push("CRON_SECRET must be at least 16 characters in production.");
  } else if (isWeakCronSecret(cronSecret)) {
    errors.push("CRON_SECRET uses a weak, repeated, or known-default value in production.");
  }

  const appMode = parseAppMode(env.APP_MODE);
  if (appMode === "hosted") {
    const appUrl = trimOrNull(env.APP_URL);
    if (!appUrl || !appUrl.toLowerCase().startsWith("https://")) {
      errors.push("APP_URL must start with https:// when APP_MODE=hosted in production.");
    }

    if (env.MOCK_STRIPE === "true") {
      errors.push("MOCK_STRIPE=true is forbidden when APP_MODE=hosted in production.");
    }

    const emailRaw = trimOrNull(env.EMAIL_PROVIDER)?.toLowerCase();
    if (emailRaw !== "smtp" && emailRaw !== "resend") {
      errors.push(
        `EMAIL_PROVIDER="${emailRaw ?? ""}" must be set to a live provider (smtp | resend) when APP_MODE=hosted in production.`
      );
    } else if (emailRaw === "smtp" && !trimOrNull(env.SMTP_HOST)) {
      errors.push("SMTP_HOST must be set when EMAIL_PROVIDER=smtp in hosted production.");
    } else if (emailRaw === "resend" && !trimOrNull(env.RESEND_API_KEY)) {
      errors.push("RESEND_API_KEY must be set when EMAIL_PROVIDER=resend in hosted production.");
    }

    const smsRaw = trimOrNull(env.SMS_PROVIDER)?.toLowerCase();
    if (smsRaw !== "twilio" && smsRaw !== "seven") {
      errors.push(
        `SMS_PROVIDER="${smsRaw ?? ""}" must be set to a live provider (twilio | seven) when APP_MODE=hosted in production.`
      );
    } else if (smsRaw === "twilio") {
      if (
        !trimOrNull(env.TWILIO_ACCOUNT_SID) ||
        !trimOrNull(env.TWILIO_AUTH_TOKEN) ||
        !trimOrNull(env.TWILIO_FROM_NUMBER)
      ) {
        errors.push(
          "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER must be set when SMS_PROVIDER=twilio in hosted production."
        );
      }
    } else if (smsRaw === "seven" && !trimOrNull(env.SEVEN_API_KEY)) {
      errors.push("SEVEN_API_KEY must be set when SMS_PROVIDER=seven in hosted production.");
    }

    if (rawMor !== "paddle" && rawMor !== "stripe_managed") {
      errors.push(
        `MOR_PROVIDER="${rawMor ?? ""}" must be set to a live provider (paddle | stripe_managed) when APP_MODE=hosted in production.`
      );
    } else if (rawMor === "paddle") {
      if (
        !trimOrNull(env.PADDLE_API_KEY) ||
        !trimOrNull(env.PADDLE_WEBHOOK_SECRET) ||
        !trimOrNull(env.PADDLE_SOLO_PRICE_ID) ||
        !trimOrNull(env.PADDLE_GROUP_PRICE_ID)
      ) {
        errors.push(
          "PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_SOLO_PRICE_ID, and PADDLE_GROUP_PRICE_ID must be set when MOR_PROVIDER=paddle in hosted production."
        );
      }
    } else if (rawMor === "stripe_managed") {
      if (!trimOrNull(env.STRIPE_SECRET_KEY) || !trimOrNull(env.STRIPE_WEBHOOK_SECRET)) {
        errors.push(
          "STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be set when MOR_PROVIDER=stripe_managed in hosted production."
        );
      }
    }

    if (env.ENABLE_LIM_P2P_POTS === "true") {
      const escrowRaw = trimOrNull(env.ESCROW_PROVIDER)?.toLowerCase();
      if (escrowRaw !== "mangopay" && escrowRaw !== "lemonway" && escrowRaw !== "stripe") {
        errors.push(
          `ESCROW_PROVIDER="${escrowRaw ?? ""}" must be set to a live provider (mangopay | lemonway | stripe) when ENABLE_LIM_P2P_POTS=true in hosted production.`
        );
      } else if (escrowRaw === "mangopay") {
        const mpWebhookSecret = trimOrNull(env.MANGOPAY_WEBHOOK_SECRET);
        if (
          !trimOrNull(env.MANGOPAY_CLIENT_ID) ||
          !trimOrNull(env.MANGOPAY_API_KEY) ||
          !mpWebhookSecret ||
          !trimOrNull(env.MANGOPAY_FEES_WALLET_ID)
        ) {
          errors.push(
            "MANGOPAY_CLIENT_ID, MANGOPAY_API_KEY, MANGOPAY_WEBHOOK_SECRET, and MANGOPAY_FEES_WALLET_ID must be set when ESCROW_PROVIDER=mangopay and ENABLE_LIM_P2P_POTS=true in hosted production."
          );
        } else if (isWeakWebhookSecret(mpWebhookSecret)) {
          errors.push(
            "MANGOPAY_WEBHOOK_SECRET must be at least 16 characters with at least 8 unique characters when ESCROW_PROVIDER=mangopay and ENABLE_LIM_P2P_POTS=true in hosted production."
          );
        }
      } else if (escrowRaw === "lemonway") {
        const lwWebhookSecret = trimOrNull(env.LEMONWAY_WEBHOOK_SECRET);
        const lwApiUrl = trimOrNull(env.LEMONWAY_API_URL);
        if (
          !lwApiUrl ||
          !trimOrNull(env.LEMONWAY_API_KEY) ||
          !trimOrNull(env.LEMONWAY_ACCOUNT_ID) ||
          !lwWebhookSecret
        ) {
          errors.push(
            "LEMONWAY_API_URL, LEMONWAY_API_KEY, LEMONWAY_ACCOUNT_ID, and LEMONWAY_WEBHOOK_SECRET must be set when ESCROW_PROVIDER=lemonway and ENABLE_LIM_P2P_POTS=true in hosted production."
          );
        } else {
          if (!isSafeHttpsExternalUrl(lwApiUrl)) {
            errors.push(
              "LEMONWAY_API_URL must be a public https:// URL (no localhost/private/loopback hosts) when ESCROW_PROVIDER=lemonway and ENABLE_LIM_P2P_POTS=true in hosted production."
            );
          }
          if (isWeakWebhookSecret(lwWebhookSecret)) {
            errors.push(
              "LEMONWAY_WEBHOOK_SECRET must be at least 16 characters with at least 8 unique characters when ESCROW_PROVIDER=lemonway and ENABLE_LIM_P2P_POTS=true in hosted production."
            );
          }
        }
      } else if (escrowRaw === "stripe") {
        if (!trimOrNull(env.STRIPE_SECRET_KEY) || !trimOrNull(env.STRIPE_WEBHOOK_SECRET)) {
          errors.push(
            "STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be set when ESCROW_PROVIDER=stripe and ENABLE_LIM_P2P_POTS=true in hosted production."
          );
        }
      }
    }

    if (trimOrNull(env.STRAVA_CLIENT_ID) && !trimOrNull(env.STRAVA_WEBHOOK_SUBSCRIPTION_ID)) {
      errors.push(
        "STRAVA_WEBHOOK_SUBSCRIPTION_ID must be set when STRAVA_CLIENT_ID is configured in hosted production."
      );
    }

    if (
      !trimOrNull(env.LEGAL_COMPANY_NAME) ||
      !trimOrNull(env.LEGAL_ADDRESS) ||
      !trimOrNull(env.LEGAL_EMAIL)
    ) {
      errors.push(
        "LEGAL_COMPANY_NAME, LEGAL_ADDRESS, and LEGAL_EMAIL (§ 5 DDG) must be set when APP_MODE=hosted in production."
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Fail-fast startup/request-boundary guard.
 * Only skips during `next build` static analysis (`NEXT_PHASE === "phase-production-build"`).
 */
export function assertProductionConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NEXT_PHASE === "phase-production-build") {
    return;
  }
  const result = validateProductionConfig(env);
  if (!result.ok) {
    throw new Error(`Invalid production configuration:\n- ${result.errors.join("\n- ")}`);
  }
}

/**
 * Returns the active encryption key, refusing weak/missing keys in production runtime.
 */
export function getEncryptionKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = trimOrNull(env.ENCRYPTION_KEY);
  if (env.NODE_ENV === "production" && env.NEXT_PHASE !== "phase-production-build") {
    if (!key || isWeakEncryptionKey(key)) {
      throw new Error("ENCRYPTION_KEY is missing or insecure in production runtime.");
    }
    return key;
  }
  return key ?? DEV_ONLY_FALLBACK_ENCRYPTION_KEY;
}

export function isHostedMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfig(env).appMode === "hosted";
}

export function isLimP2pEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfig(env).enableLimP2pPots;
}

export function isCommitmentCashbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfig(env).enableCommitmentCashbackPass;
}

export function isPublicShamePhotosEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfig(env).enablePublicShamePhotos;
}

export function isDevEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV ?? "development") !== "production";
}
