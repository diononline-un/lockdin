#!/bin/sh
set -eu

count_unique_chars() {
  printf '%s' "$1" | awk '{
    split($0, chars, "")
    n = 0
    for (i = 1; i <= length($0); i++) {
      c = chars[i]
      if (!(c in seen)) {
        seen[c] = 1
        n++
      }
    }
    print n
  }'
}

# Strict Production Fail-Fast (Invariant K-06 / RT-K05 / RT-N01)
if [ "${NODE_ENV:-}" = "production" ]; then
  if [ -z "${DATABASE_URL:-}" ]; then
    echo "FATAL [K-06]: DATABASE_URL must be set in production." >&2
    exit 1
  fi

  ENC_KEY="${ENCRYPTION_KEY:-}"
  CRON_SEC="${CRON_SECRET:-}"
  ENC_KEY_LOWER=$(printf '%s' "$ENC_KEY" | tr '[:upper:]' '[:lower:]')
  CRON_SEC_LOWER=$(printf '%s' "$CRON_SEC" | tr '[:upper:]' '[:lower:]')

  if [ -z "$ENC_KEY" ] || [ "${#ENC_KEY}" -lt 32 ]; then
    echo "FATAL [K-06]: ENCRYPTION_KEY must be set and at least 32 characters in production." >&2
    exit 1
  fi
  if [ "$(count_unique_chars "$ENC_KEY_LOWER")" -lt 10 ]; then
    echo "FATAL [K-06]: ENCRYPTION_KEY has insufficient entropy (at least 10 unique characters required) in production." >&2
    exit 1
  fi
  case "$ENC_KEY_LOWER" in
    00000000000000000000000000000000*|0123456789abcdef*|lockdin-dev*|change-me*|changeme*|replace-with*|your-encryption-key*|dev-encryption*|test-encryption*|example*)
      echo "FATAL [K-06]: ENCRYPTION_KEY uses an insecure default/placeholder value in production." >&2
      exit 1
      ;;
  esac

  if [ -z "$CRON_SEC" ] || [ "${#CRON_SEC}" -lt 16 ]; then
    echo "FATAL [K-06]: CRON_SECRET must be set and at least 16 characters in production." >&2
    exit 1
  fi
  if [ "$(count_unique_chars "$CRON_SEC_LOWER")" -lt 8 ]; then
    echo "FATAL [K-06]: CRON_SECRET has insufficient entropy (at least 8 unique characters required) in production." >&2
    exit 1
  fi
  case "$CRON_SEC_LOWER" in
    lockdin-change-this-cron-secret|dev-cron-secret|cron-secret|change-me*|changeme*|replace-with*|your-encryption-key*|your-cron*|test-cron*|dev-cron*|lockdin-dev*|example*)
      echo "FATAL [K-06]: CRON_SECRET uses an insecure default/placeholder value in production." >&2
      exit 1
      ;;
  esac

  APP_MODE_LOWER=$(printf '%s' "${APP_MODE:-selfhosted}" | tr '[:upper:]' '[:lower:]')
  if [ "$APP_MODE_LOWER" = "hosted" ]; then
    APP_URL_LOWER=$(printf '%s' "${APP_URL:-}" | tr '[:upper:]' '[:lower:]')
    case "$APP_URL_LOWER" in
      https://*) ;;
      *)
        echo "FATAL [K-06]: APP_URL must start with https:// in production hosted mode." >&2
        exit 1
        ;;
    esac

    MOCK_STRIPE_LOWER=$(printf '%s' "${MOCK_STRIPE:-false}" | tr '[:upper:]' '[:lower:]')
    if [ "$MOCK_STRIPE_LOWER" = "true" ]; then
      echo "FATAL [K-06]: MOCK_STRIPE=true is forbidden in production hosted mode." >&2
      exit 1
    fi

    EMAIL_PROV_LOWER=$(printf '%s' "${EMAIL_PROVIDER:-}" | tr '[:upper:]' '[:lower:]')
    case "$EMAIL_PROV_LOWER" in
      smtp)
        if [ -z "${SMTP_HOST:-}" ]; then
          echo "FATAL [K-06]: SMTP_HOST must be set when EMAIL_PROVIDER=smtp in production hosted mode." >&2
          exit 1
        fi
        ;;
      resend)
        if [ -z "${RESEND_API_KEY:-}" ]; then
          echo "FATAL [K-06]: RESEND_API_KEY must be set when EMAIL_PROVIDER=resend in production hosted mode." >&2
          exit 1
        fi
        ;;
      *)
        echo "FATAL [K-06]: EMAIL_PROVIDER must be smtp or resend in production hosted mode." >&2
        exit 1
        ;;
    esac

    SMS_PROV_LOWER=$(printf '%s' "${SMS_PROVIDER:-}" | tr '[:upper:]' '[:lower:]')
    case "$SMS_PROV_LOWER" in
      twilio)
        if [ -z "${TWILIO_ACCOUNT_SID:-}" ] || [ -z "${TWILIO_AUTH_TOKEN:-}" ] || [ -z "${TWILIO_FROM_NUMBER:-}" ]; then
          echo "FATAL [K-06]: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER must be set when SMS_PROVIDER=twilio in production hosted mode." >&2
          exit 1
        fi
        ;;
      seven)
        if [ -z "${SEVEN_API_KEY:-}" ]; then
          echo "FATAL [K-06]: SEVEN_API_KEY must be set when SMS_PROVIDER=seven in production hosted mode." >&2
          exit 1
        fi
        ;;
      *)
        echo "FATAL [K-06]: SMS_PROVIDER must be twilio or seven in production hosted mode." >&2
        exit 1
        ;;
    esac

    MOR_PROV_LOWER=$(printf '%s' "${MOR_PROVIDER:-}" | tr '[:upper:]' '[:lower:]')
    case "$MOR_PROV_LOWER" in
      paddle)
        if [ -z "${PADDLE_API_KEY:-}" ] || [ -z "${PADDLE_WEBHOOK_SECRET:-}" ] || [ -z "${PADDLE_SOLO_PRICE_ID:-}" ] || [ -z "${PADDLE_GROUP_PRICE_ID:-}" ]; then
          echo "FATAL [K-06]: PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_SOLO_PRICE_ID, and PADDLE_GROUP_PRICE_ID must be set when MOR_PROVIDER=paddle in production hosted mode." >&2
          exit 1
        fi
        ;;
      stripe_managed)
        if [ -z "${STRIPE_SECRET_KEY:-}" ] || [ -z "${STRIPE_WEBHOOK_SECRET:-}" ]; then
          echo "FATAL [K-06]: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be set when MOR_PROVIDER=stripe_managed in production hosted mode." >&2
          exit 1
        fi
        ;;
      *)
        echo "FATAL [K-06]: MOR_PROVIDER must be paddle or stripe_managed in production hosted mode." >&2
        exit 1
        ;;
    esac

    ENABLE_LIM_LOWER=$(printf '%s' "${ENABLE_LIM_P2P_POTS:-false}" | tr '[:upper:]' '[:lower:]')
    if [ "$ENABLE_LIM_LOWER" = "true" ]; then
      ESCROW_PROV_LOWER=$(printf '%s' "${ESCROW_PROVIDER:-}" | tr '[:upper:]' '[:lower:]')
      case "$ESCROW_PROV_LOWER" in
        mangopay)
          if [ -z "${MANGOPAY_CLIENT_ID:-}" ] || [ -z "${MANGOPAY_API_KEY:-}" ] || [ -z "${MANGOPAY_WEBHOOK_SECRET:-}" ] || [ -z "${MANGOPAY_FEES_WALLET_ID:-}" ]; then
            echo "FATAL [K-06]: MANGOPAY_CLIENT_ID, MANGOPAY_API_KEY, MANGOPAY_WEBHOOK_SECRET, and MANGOPAY_FEES_WALLET_ID must be set when ESCROW_PROVIDER=mangopay and ENABLE_LIM_P2P_POTS=true in production hosted mode." >&2
            exit 1
          fi
          MP_WH_LOWER=$(printf '%s' "${MANGOPAY_WEBHOOK_SECRET}" | tr '[:upper:]' '[:lower:]')
          if [ "${#MANGOPAY_WEBHOOK_SECRET}" -lt 16 ] || [ "$(count_unique_chars "$MP_WH_LOWER")" -lt 8 ]; then
            echo "FATAL [K-06]: MANGOPAY_WEBHOOK_SECRET must be at least 16 characters with at least 8 unique characters." >&2
            exit 1
          fi
          ;;
        lemonway)
          if [ -z "${LEMONWAY_API_URL:-}" ] || [ -z "${LEMONWAY_API_KEY:-}" ] || [ -z "${LEMONWAY_ACCOUNT_ID:-}" ] || [ -z "${LEMONWAY_WEBHOOK_SECRET:-}" ]; then
            echo "FATAL [K-06]: LEMONWAY_API_URL, LEMONWAY_API_KEY, LEMONWAY_ACCOUNT_ID, and LEMONWAY_WEBHOOK_SECRET must be set when ESCROW_PROVIDER=lemonway and ENABLE_LIM_P2P_POTS=true in production hosted mode." >&2
            exit 1
          fi
          LW_URL_LOWER=$(printf '%s' "${LEMONWAY_API_URL}" | tr '[:upper:]' '[:lower:]')
          case "$LW_URL_LOWER" in
            https://*) ;;
            *)
              echo "FATAL [K-06]: LEMONWAY_API_URL must start with https:// in production hosted mode." >&2
              exit 1
              ;;
          esac
          LW_WH_LOWER=$(printf '%s' "${LEMONWAY_WEBHOOK_SECRET}" | tr '[:upper:]' '[:lower:]')
          if [ "${#LEMONWAY_WEBHOOK_SECRET}" -lt 16 ] || [ "$(count_unique_chars "$LW_WH_LOWER")" -lt 8 ]; then
            echo "FATAL [K-06]: LEMONWAY_WEBHOOK_SECRET must be at least 16 characters with at least 8 unique characters." >&2
            exit 1
          fi
          ;;
        stripe)
          if [ -z "${STRIPE_SECRET_KEY:-}" ] || [ -z "${STRIPE_WEBHOOK_SECRET:-}" ]; then
            echo "FATAL [K-06]: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be set when ESCROW_PROVIDER=stripe and ENABLE_LIM_P2P_POTS=true in production hosted mode." >&2
            exit 1
          fi
          ;;
        *)
          echo "FATAL [K-06]: ESCROW_PROVIDER must be mangopay, lemonway, or stripe when ENABLE_LIM_P2P_POTS=true in production hosted mode." >&2
          exit 1
          ;;
      esac
    fi

    if [ -n "${STRAVA_CLIENT_ID:-}" ] && [ -z "${STRAVA_WEBHOOK_SUBSCRIPTION_ID:-}" ]; then
      echo "FATAL [NEW-M04]: STRAVA_WEBHOOK_SUBSCRIPTION_ID must be set when STRAVA_CLIENT_ID is configured in production hosted mode." >&2
      exit 1
    fi

    if [ -z "${LEGAL_COMPANY_NAME:-}" ] || [ -z "${LEGAL_ADDRESS:-}" ] || [ -z "${LEGAL_EMAIL:-}" ]; then
      echo "FATAL [K-06]: LEGAL_COMPANY_NAME, LEGAL_ADDRESS, and LEGAL_EMAIL (§ 5 DDG) must be set in production hosted mode." >&2
      exit 1
    fi
  fi
fi

# Apply database schema idempotently with retry (RT-N01)
if [ -n "${DATABASE_URL:-}" ]; then
  echo "[lockdin] Syncing PostgreSQL schema..."
  PUSH_OK=0
  ATTEMPT=1
  while [ "$ATTEMPT" -le 5 ]; do
    if npx drizzle-kit push --force; then
      PUSH_OK=1
      break
    fi
    echo "[lockdin] drizzle-kit push attempt ${ATTEMPT}/5 failed; retrying in 2s..." >&2
    ATTEMPT=$((ATTEMPT + 1))
    sleep 2
  done
  if [ "$PUSH_OK" -ne 1 ]; then
    if [ "${NODE_ENV:-}" = "production" ]; then
      echo "FATAL [RT-N01]: drizzle-kit push failed after 5 attempts in production." >&2
      exit 1
    fi
    echo "[lockdin] Warning: drizzle-kit push deferred after 5 attempts (non-production)." >&2
  fi
fi

# Optional internal cron loop (pass CRON_SECRET via stdin to hide from /proc/<pid>/cmdline)
if [ "${ENABLE_INTERNAL_CRON:-false}" = "true" ] && [ -n "${CRON_SECRET:-}" ]; then
  INTERVAL="${CRON_INTERVAL_SECONDS:-1800}"
  (
    sleep 20
    while true; do
      printf 'header = "Authorization: Bearer %s"\n' "$CRON_SECRET" | \
        curl -sf -X POST -K - \
          "http://127.0.0.1:${PORT:-3000}/api/cron/run" >/dev/null 2>&1 || true
      sleep "$INTERVAL"
    done
  ) &
fi

exec node server.js
