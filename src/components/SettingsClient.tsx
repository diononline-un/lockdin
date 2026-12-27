"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileWarning,
  Gift,
  Info,
  Link2,
  Lock,
  RefreshCw,
  Shield,
  Smartphone,
  Target,
  Trash2,
} from "lucide-react";
import type {
  CommitmentPayoutCadence,
  CommitmentPassStatus,
  CommitmentTier,
  EscrowKycLevel,
  EscrowProvider,
} from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { cn, formatMoney, formatShortDate } from "@/lib/format";
import { StripeCardElement } from "./StripeCardElement";

const COMMON_TIMEZONES = [
  "Europe/Berlin",
  "Europe/Vienna",
  "Europe/Zurich",
  "Europe/Paris",
  "Europe/Madrid",
  "Europe/London",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
];

export interface SettingsInvoiceItem {
  id: string;
  provider: string;
  kind: string;
  grossAmountCents: number;
  vatAmountCents: number;
  currency: string;
  status: string;
  hostedReceiptUrl: string | null;
  createdAt: string;
}

export interface SettingsCommitmentTierItem {
  id: CommitmentTier;
  label: "IRON" | "TITANIUM" | "OBSIDIAN";
  tagline: { en: string; de: string };
  grossAmountCents: number;
  serviceFeeCents: number;
  maxCashbackCents: number;
  perBlockCashbackCents: number;
}

export interface SettingsCommitmentPassItem {
  id: string;
  pactId: string | null;
  tier: CommitmentTier;
  grossAmountCents: number;
  serviceFeeCents: number;
  maxCashbackCents: number;
  earnedCashbackCents: number;
  forfeitedCents: number;
  refundedCashbackCents: number;
  payoutCadence: CommitmentPayoutCadence;
  minWorkoutsPerWeek: number;
  durationWeeks: number;
  blocksTotal: number;
  blocksPassed: number;
  blocksEvaluated: number;
  status: CommitmentPassStatus;
  currency: string;
  startsAt: string;
  endsAt: string;
  blockStates: Array<"passed" | "missed" | "pending">;
}

export interface SettingsClientProps {
  user: SafeUser;
  appUrl: string;
  operatorName: string;
  morProvider: string;
  soloPriceCents: number;
  groupPriceCents: number;
  limP2pEnabled: boolean;
  commitmentCashbackEnabled: boolean;
  commitmentPassServiceFeeCents: number;
  commitmentTiers: SettingsCommitmentTierItem[];
  commitmentPasses: SettingsCommitmentPassItem[];
  escrowProvider: EscrowProvider;
  escrowKycLevel: EscrowKycLevel;
  escrowWalletId: string | null;
  publicShamePhotosEnabled: boolean;
  stripePublishableKey: string | null;
  stripeMockMode: boolean;
  vapidPublicKey: string | null;
  hasActivePact: boolean;
  graceLedgerEntryIds: string[];
  timezoneCooldownUntil: string | null;
  hevyConnected: boolean;
  hevyWebhookToken: string | null;
  stravaConnected: boolean;
  iosWebhookToken: string | null;
  invoices: SettingsInvoiceItem[];
  referral: {
    code: string;
    heldCents: number;
    payableCents: number;
    paidCents: number;
    refundedCents: number;
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function isSafeHttpsUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

function isSafeRedirectUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  if (raw.startsWith("/") && !raw.startsWith("//")) return true;
  if (isSafeHttpsUrl(raw)) return true;
  if (typeof window !== "undefined") {
    try {
      return new URL(raw).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

export function SettingsClient({
  user,
  appUrl,
  operatorName,
  morProvider,
  soloPriceCents,
  groupPriceCents,
  limP2pEnabled,
  commitmentCashbackEnabled,
  commitmentPassServiceFeeCents,
  commitmentTiers,
  commitmentPasses,
  escrowProvider,
  escrowKycLevel,
  escrowWalletId,
  publicShamePhotosEnabled,
  stripePublishableKey,
  stripeMockMode,
  vapidPublicKey,
  hasActivePact,
  graceLedgerEntryIds,
  timezoneCooldownUntil,
  hevyConnected,
  hevyWebhookToken,
  stravaConnected,
  iosWebhookToken,
  invoices,
  referral,
}: SettingsClientProps) {
  const router = useRouter();
  const { locale, t } = useI18n();

  // Profile state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [paypalHandle, setPaypalHandle] = useState(user.paypalMeHandle ?? "");
  const [timezone, setTimezone] = useState(user.timezone);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // SMS OTP
  const [phoneInput, setPhoneInput] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [smsAlertsEnabled, setSmsAlertsEnabled] = useState(user.smsAlertsEnabled);
  const [smsStatus, setSmsStatus] = useState<string | null>(null);
  const [smsErr, setSmsErr] = useState<string | null>(null);

  // Web Push
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [pushErr, setPushErr] = useState<string | null>(null);

  // Season Pass (§ 312j + § 356 Abs. 4)
  const [selectedTier, setSelectedTier] = useState<"solo" | "group">("solo");
  const [passWithdrawalChecked, setPassWithdrawalChecked] = useState(false);
  const [passBusy, setPassBusy] = useState(false);
  const [passErr, setPassErr] = useState<string | null>(null);

  // Commitment Cashback Pass (§ 312j + § 356 Abs. 4)
  const [selectedCommitmentTier, setSelectedCommitmentTier] = useState<CommitmentTier>("iron");
  const [commitmentCadence, setCommitmentCadence] = useState<CommitmentPayoutCadence>("year_end");
  const [commitmentWithdrawalChecked, setCommitmentWithdrawalChecked] = useState(false);
  const [commitmentBusy, setCommitmentBusy] = useState(false);
  const [commitmentErr, setCommitmentErr] = useState<string | null>(null);
  const [commitmentMsg, setCommitmentMsg] = useState<string | null>(null);
  const [commitmentInfo, setCommitmentInfo] = useState<string | null>(null);
  const [claimingPassId, setClaimingPassId] = useState<string | null>(null);

  // LIM & Escrow Actions
  const [limBusy, setLimBusy] = useState(false);
  const [limErr, setLimErr] = useState<string | null>(null);
  const [limMsg, setLimMsg] = useState<string | null>(null);
  const [escrowBusy, setEscrowBusy] = useState(false);
  const [escrowErr, setEscrowErr] = useState<string | null>(null);
  const [escrowMsg, setEscrowMsg] = useState<string | null>(null);

  // Integrations
  const [hevyApiKey, setHevyApiKey] = useState("");
  const [hevyMsg, setHevyMsg] = useState<string | null>(null);
  const [hevyErr, setHevyErr] = useState<string | null>(null);
  const [iosTokenState, setIosTokenState] = useState(iosWebhookToken);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Privacy & Consents
  const [art9Consent, setArt9Consent] = useState(
    Boolean(user.art9ConsentAt && !user.art9ConsentRevokedAt)
  );
  const [cycleRecoveryOptIn, setCycleRecoveryOptIn] = useState(user.cycleRecoveryOptIn);
  const [publicLeaderboardOptIn, setPublicLeaderboardOptIn] = useState(
    user.publicLeaderboardOptIn
  );
  const [publicShameOptIn, setPublicShameOptIn] = useState(user.publicShameOptIn);
  const [publicShamePhotosOptIn, setPublicShamePhotosOptIn] = useState(
    user.publicShamePhotosOptIn
  );
  const [privacyMsg, setPrivacyMsg] = useState<string | null>(null);
  const [privacyErr, setPrivacyErr] = useState<string | null>(null);

  // Art. 17 Delete
  const expectedDeleteWord = locale === "de" ? "LOESCHEN" : "DELETE";
  const [deletePhrase, setDeletePhrase] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  const tzLocked = hasActivePact || Boolean(timezoneCooldownUntil);
  const tzOptions = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveProfile = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setProfileErr(null);
    setProfileMsg(null);
    setSavingProfile(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: displayName.trim(),
          paypalMeHandle: paypalHandle.trim() || null,
          timezone: tzLocked ? user.timezone : timezone,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setProfileErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setProfileMsg(t.ui.settings.profileSaved);
      router.refresh();
    } catch {
      setProfileErr(t.common.networkError);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendPhoneOtp = async () => {
    setSmsErr(null);
    setSmsStatus(null);
    try {
      const res = await fetch("/api/auth/phone/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: phoneInput.trim() }),
      });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setSmsErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setSmsStatus(t.ui.settings.smsSent);
    } catch {
      setSmsErr(t.common.networkError);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    setSmsErr(null);
    setSmsStatus(null);
    try {
      const res = await fetch("/api/auth/phone/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: phoneInput.trim(), code: smsCode.trim() }),
      });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setSmsErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setSmsStatus(t.ui.settings.smsVerifiedSuccess);
      router.refresh();
    } catch {
      setSmsErr(t.common.networkError);
    }
  };

  const handleToggleSmsAlerts = async (next: boolean) => {
    setSmsAlertsEnabled(next);
    await fetch("/api/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ smsAlertsEnabled: next }),
    }).catch(() => null);
  };

  const handleSubscribePush = async () => {
    setPushErr(null);
    setPushStatus(null);
    if (!vapidPublicKey || typeof window === "undefined" || !("serviceWorker" in navigator)) {
      setPushErr(t.ui.settings.pushUnavailable);
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) {
        setPushErr(t.common.errorGeneric);
        return;
      }
      setPushStatus(t.ui.settings.pushActive);
    } catch {
      setPushErr(t.common.errorGeneric);
    }
  };

  const handleUnsubscribePush = async () => {
    setPushErr(null);
    setPushStatus(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => null);
        await sub.unsubscribe();
      }
      setPushStatus(t.common.disabled);
    } catch {
      setPushErr(t.common.errorGeneric);
    }
  };

  const selectedGrossCents = selectedTier === "group" ? groupPriceCents : soloPriceCents;
  const approxVatCents = selectedGrossCents - Math.round((selectedGrossCents * 100) / 119);

  const handleOrderSeasonPass = async () => {
    setPassErr(null);
    if (!passWithdrawalChecked) {
      setPassErr(t.ui.pact.withdrawalError);
      return;
    }
    setPassBusy(true);
    try {
      const res = await fetch("/api/hosted/season-pass/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tier: selectedTier,
          ctaLabel: t.settings.orderPaidBtn,
          withdrawalConsentChecked: true,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        checkoutUrl?: string;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.checkoutUrl) {
        setPassErr(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      window.location.assign(data.checkoutUrl);
    } catch {
      setPassErr(t.common.networkError);
    } finally {
      setPassBusy(false);
    }
  };

  const activeCommitmentTier =
    commitmentTiers.find((tier) => tier.id === selectedCommitmentTier) ?? commitmentTiers[0];
  const commitmentGrossVatApproxCents = activeCommitmentTier
    ? activeCommitmentTier.grossAmountCents -
      Math.round((activeCommitmentTier.grossAmountCents * 100) / 119)
    : 0;
  const commitmentFeeVatApproxCents = activeCommitmentTier
    ? activeCommitmentTier.serviceFeeCents -
      Math.round((activeCommitmentTier.serviceFeeCents * 100) / 119)
    : 0;

  const handleOrderCommitmentPass = async () => {
    setCommitmentErr(null);
    setCommitmentMsg(null);
    setCommitmentInfo(null);
    if (!commitmentCashbackEnabled) {
      setCommitmentErr(t.ui.settings.commitmentGatedNote);
      return;
    }
    if (!commitmentWithdrawalChecked) {
      setCommitmentErr(t.ui.pact.withdrawalError);
      return;
    }
    setCommitmentBusy(true);
    try {
      const res = await fetch("/api/hosted/commitment-pass/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tier: selectedCommitmentTier,
          payoutCadence: commitmentCadence,
          ctaLabel: t.settings.orderPaidBtn,
          withdrawalConsentChecked: true,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        checkoutUrl?: string;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setCommitmentErr(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      if (isSafeRedirectUrl(data?.checkoutUrl)) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      setCommitmentMsg(t.ui.settings.commitmentOrderSuccess);
      setCommitmentWithdrawalChecked(false);
      router.refresh();
    } catch {
      setCommitmentErr(t.common.networkError);
    } finally {
      setCommitmentBusy(false);
    }
  };

  const handleClaimCashback = async (commitmentPassId: string) => {
    setCommitmentErr(null);
    setCommitmentMsg(null);
    setCommitmentInfo(null);
    setClaimingPassId(commitmentPassId);
    try {
      const res = await fetch("/api/hosted/commitment-pass/payout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commitmentPassId }),
      });
      const data = (await res.json().catch(() => null)) as {
        amountCents?: number;
        manualActionRequired?: boolean;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setCommitmentErr(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      if (res.status === 202 || data?.manualActionRequired === true) {
        const amtSuffix =
          typeof data?.amountCents === "number"
            ? ` (${formatMoney(data.amountCents, "EUR", locale)})`
            : "";
        setCommitmentInfo(`${t.ui.settings.commitmentManualPayoutQueued}${amtSuffix}`);
        router.refresh();
        return;
      }
      setCommitmentMsg(
        typeof data?.amountCents === "number"
          ? `${t.ui.settings.commitmentClaimSuccess} (${formatMoney(data.amountCents, "EUR", locale)})`
          : t.ui.settings.commitmentClaimSuccess
      );
      router.refresh();
    } catch {
      setCommitmentErr(t.common.networkError);
    } finally {
      setClaimingPassId(null);
    }
  };

  const handleEscrowOnboard = async () => {
    setEscrowErr(null);
    setEscrowMsg(null);
    if (!limP2pEnabled) {
      setEscrowErr(t.ui.settings.escrowGatedNote);
      return;
    }
    setEscrowBusy(true);
    try {
      const res = await fetch("/api/hosted/escrow/onboard", { method: "POST" });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        kycUrl?: string;
        onboardingUrl?: string;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setEscrowErr(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      const nextUrl = data?.url ?? data?.kycUrl ?? data?.onboardingUrl;
      if (isSafeRedirectUrl(nextUrl)) {
        window.location.assign(nextUrl);
        return;
      }
      setEscrowMsg(t.ui.settings.escrowOnboardSuccess);
      router.refresh();
    } catch {
      setEscrowErr(t.common.networkError);
    } finally {
      setEscrowBusy(false);
    }
  };

  const getEscrowProviderLabel = (provider: EscrowProvider) => {
    if (provider === "mangopay") return t.ui.settings.escrowProviderMangopay;
    if (provider === "lemonway") return t.ui.settings.escrowProviderLemonway;
    if (provider === "stripe") return t.ui.settings.escrowProviderStripe;
    return t.ui.settings.escrowProviderMock;
  };

  const getCommitmentStatusLabel = (status: CommitmentPassStatus) => {
    switch (status) {
      case "pending_payment":
        return t.ui.settings.commitmentStatusPendingPayment;
      case "active":
        return t.ui.settings.commitmentStatusActive;
      case "completed_pending_payout":
        return t.ui.settings.commitmentStatusCompletedPending;
      case "settled":
        return t.ui.settings.commitmentStatusSettled;
      case "cancelled":
        return t.ui.settings.commitmentStatusCancelled;
      case "refunded":
        return t.ui.settings.commitmentStatusRefunded;
    }
  };

  const handleConnectOnboard = async () => {
    setLimErr(null);
    setLimMsg(null);
    setLimBusy(true);
    try {
      const res = await fetch("/api/hosted/lim/connect-onboard", { method: "POST" });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setLimErr(data?.message || data?.error || t.common.errorGeneric);
        return;
      }
      if (data?.url) window.location.assign(data.url);
    } catch {
      setLimErr(t.common.networkError);
    } finally {
      setLimBusy(false);
    }
  };

  const handleRetryGrace = async () => {
    if (graceLedgerEntryIds.length === 0) return;
    setLimErr(null);
    setLimMsg(null);
    setLimBusy(true);
    try {
      for (const ledgerEntryId of graceLedgerEntryIds) {
        const res = await fetch("/api/hosted/lim/retry-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ledgerEntryId }),
        });
        const data = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        if (!res.ok) {
          setLimErr(data?.message || data?.error || t.common.errorGeneric);
          return;
        }
      }
      setLimMsg(t.common.confirm);
      router.refresh();
    } catch {
      setLimErr(t.common.networkError);
    } finally {
      setLimBusy(false);
    }
  };

  const handleSaveHevy = async () => {
    setHevyErr(null);
    setHevyMsg(null);
    try {
      const res = await fetch("/api/integrations/hevy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: hevyApiKey.trim() }),
      });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setHevyErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setHevyApiKey("");
      setHevyMsg(t.ui.settings.hevyConnected);
      router.refresh();
    } catch {
      setHevyErr(t.common.networkError);
    }
  };

  const handleSyncHevy = async () => {
    setHevyErr(null);
    setHevyMsg(null);
    try {
      const res = await fetch("/api/integrations/hevy/sync", { method: "POST" });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setHevyErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setHevyMsg(t.common.confirm);
    } catch {
      setHevyErr(t.common.networkError);
    }
  };

  const handleRotateIos = async () => {
    try {
      const res = await fetch("/api/integrations/shortcut", { method: "POST" });
      const body = (await res.json().catch(() => null)) as {
        webhookToken?: string;
        token?: string;
      } | null;
      const next = body?.webhookToken ?? body?.token;
      if (res.ok && next) {
        setIosTokenState(next);
      }
    } catch {
      // Ignore
    }
  };

  const handleSavePrivacy = async () => {
    setPrivacyErr(null);
    setPrivacyMsg(null);
    try {
      const art9Res = await fetch("/api/account/art9-consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consent: art9Consent }),
      });
      if (!art9Res.ok) {
        const body = (await art9Res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setPrivacyErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }

      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cycleRecoveryOptIn: art9Consent ? cycleRecoveryOptIn : false,
          publicLeaderboardOptIn,
          publicShameOptIn,
          publicShamePhotosOptIn:
            art9Consent && publicShamePhotosEnabled ? publicShamePhotosOptIn : false,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setPrivacyErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      setPrivacyMsg(t.ui.settings.consentsSaved);
      router.refresh();
    } catch {
      setPrivacyErr(t.common.networkError);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteErr(null);
    if (deletePhrase.trim() !== expectedDeleteWord) {
      setDeleteErr(t.ui.settings.deleteWrongPhrase);
      return;
    }
    setDeleteBusy(true);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        setDeleteErr(body?.message || body?.error || t.common.errorGeneric);
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setDeleteErr(t.common.networkError);
    } finally {
      setDeleteBusy(false);
    }
  };

  const baseAppUrl = appUrl.replace(/\/+$/, "");
  const referralUrl = `${baseAppUrl}/register?ref=${encodeURIComponent(referral.code)}`;
  const hevyWebhookUrl = hevyWebhookToken
    ? `${baseAppUrl}/api/webhooks/hevy/${hevyWebhookToken}`
    : `${baseAppUrl}/api/webhooks/hevy/<token>`;
  const iosWebhookUrl = iosTokenState
    ? `${baseAppUrl}/api/webhooks/shortcut/${iosTokenState}`
    : `${baseAppUrl}/api/webhooks/shortcut/<token>`;
  const iosJsonSnippet = JSON.stringify(
    {
      title: "Morning Run",
      category: "cardio",
      durationMinutes: 45,
      distanceMeters: 7200,
      calories: 520,
    },
    null,
    2
  );

  const formatPassTier = (tier: string) => {
    if (tier === "solo") return t.ui.dashboard.tierSolo;
    if (tier === "group") return t.ui.dashboard.tierGroup;
    return t.ui.dashboard.tierNone;
  };

  const formatInvoiceKind = (kind: string) => {
    if (kind === "season_pass" || kind === "season_pass_solo" || kind === "season_pass_group") {
      return t.ui.settings.invoiceKindPass;
    }
    if (kind === "lim_stake" || kind === "lim_penalty") return t.ui.settings.invoiceKindLim;
    return kind.replace(/_/g, " ");
  };

  const formatInvoiceStatus = (status: string) => {
    if (status === "paid" || status === "succeeded") return t.ui.settings.invoiceStatusPaid;
    if (status === "pending" || status === "open") return t.ui.settings.invoiceStatusPending;
    if (status === "failed") return t.ui.settings.invoiceStatusFailed;
    if (status === "refunded") return t.ui.settings.invoiceStatusRefunded;
    return status.replace(/_/g, " ");
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6 sm:gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[var(--text-primary)]">
          {t.settings.title}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t.settings.subtitle}</p>
      </div>

      {/* 1. Profile & Timezone */}
      <form onSubmit={handleSaveProfile} className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
        <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
          {t.settings.profileSection}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="st-name" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.settings.displayNameLabel}
            </label>
            <input
              id="st-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="input-dark"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="st-paypal" className="text-xs font-semibold text-[var(--text-primary)]">
              {t.settings.paypalHandleLabel}
            </label>
            <input
              id="st-paypal"
              type="text"
              value={paypalHandle}
              onChange={(e) => setPaypalHandle(e.target.value)}
              placeholder="alex.lockdin"
              className="input-dark font-mono-num"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="st-tz" className="text-xs font-semibold text-[var(--text-primary)]">
            {t.settings.timezoneLabel}
          </label>
          <select
            id="st-tz"
            disabled={tzLocked}
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="input-dark font-mono-num text-xs"
          >
            {tzOptions.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
            <Lock className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
            <span>
              {hasActivePact
                ? t.ui.settings.timezoneLockedPact
                : timezoneCooldownUntil
                  ? `${t.ui.settings.timezoneCooldownActive} ${formatShortDate(timezoneCooldownUntil, locale)}.`
                  : t.settings.timezoneCooldownNotice}
            </span>
          </p>
        </div>

        {profileErr && <p className="text-xs text-[var(--accent-orange)]">{profileErr}</p>}
        {profileMsg && <p className="text-xs text-[var(--accent-volt-text)]">{profileMsg}</p>}

        <button type="submit" disabled={savingProfile} className="btn-volt text-xs py-2.5 self-start">
          {savingProfile ? t.common.saving : t.settings.saveProfileBtn}
        </button>
      </form>

      {/* 2. Hosted Season Pass (§ 312j Abs. 3 & 4 BGB + PAngV) */}
      <section id="season-pass" className="surface-panel p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.settings.seasonPassSection}
          </h2>
          <span className="font-mono-num text-xs px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent-volt-text)]">
            {t.settings.seasonPassCurrentLabel}: {formatPassTier(user.seasonPassTier)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(
            [
              {
                id: "solo" as const,
                badge: t.ui.settings.soloLabel,
                title: t.settings.seasonPassSoloTitle,
                price: formatMoney(soloPriceCents, "EUR", locale),
                desc: t.settings.seasonPassSoloDesc,
              },
              {
                id: "group" as const,
                badge: t.ui.settings.groupLabel,
                title: t.settings.seasonPassGroupTitle,
                price: formatMoney(groupPriceCents, "EUR", locale),
                desc: t.settings.seasonPassGroupDesc,
              },
            ]
          ).map((tier) => {
            const active = selectedTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => setSelectedTier(tier.id)}
                className={cn(
                  "text-left p-4 rounded-[12px] border transition-colors cursor-pointer flex flex-col gap-1.5",
                  active
                    ? "bg-[var(--bg-elevated)] border-[var(--accent-volt-border)] ring-1 ring-[var(--accent-volt-border)]"
                    : "bg-[var(--bg-input)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                )}
              >
                <span className="font-mono-num text-[10px] font-bold text-[var(--accent-volt-text)]">
                  {tier.badge}
                </span>
                <span className="text-sm font-bold text-[var(--text-primary)]">{tier.title}</span>
                <span className="font-mono-num text-xl font-bold text-[var(--text-primary)]">
                  {tier.price}{" "}
                  <span className="text-xs font-normal text-[var(--text-secondary)]">
                    / {t.common.year} · {t.common.inclVat}
                  </span>
                </span>
                <span className="text-xs text-[var(--text-secondary)] leading-relaxed">{tier.desc}</span>
              </button>
            );
          })}
        </div>

        {/* § 312j Abs. 3 Order Summary */}
        <div className="surface-elevated p-4 sm:p-5 border border-[var(--accent-volt-border)] flex flex-col gap-3">
          <h3 className="font-mono-num text-xs font-bold uppercase tracking-wider text-[var(--accent-volt-text)]">
            {t.settings.orderSummaryTitle}
          </h3>
          <dl className="flex flex-col gap-2 text-xs text-[var(--text-secondary)]">
            <div className="flex justify-between gap-2">
              <dt>{t.ui.settings.selectedPlanLabel}</dt>
              <dd className="text-[var(--text-primary)] font-semibold">
                {selectedTier === "group"
                  ? t.settings.seasonPassGroupTitle
                  : t.settings.seasonPassSoloTitle}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t.settings.orderGrossLabel}</dt>
              <dd className="font-mono-num font-bold text-[var(--text-primary)]">
                {formatMoney(selectedGrossCents, "EUR", locale)} ({t.common.inclVat})
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t.settings.orderVatLabel}</dt>
              <dd className="font-mono-num text-[var(--text-primary)]">
                ~{formatMoney(approxVatCents, "EUR", locale)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t.settings.orderTermLabel}</dt>
              <dd className="text-right text-[var(--text-primary)]">{t.settings.orderTermAnnual}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t.settings.orderPartnerLabel}</dt>
              <dd className="text-right text-[var(--text-primary)] font-medium">
                {morProvider === "paddle"
                  ? "Paddle.com Market Limited (MoR)"
                  : morProvider === "stripe_managed"
                    ? `${operatorName} (Stripe Tax)`
                    : `${operatorName} (Self-Hosted / Mock)`}
              </dd>
            </div>
          </dl>
          <p className="text-[11px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2">
            {t.settings.orderFeeNote}
          </p>

          <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer">
            <input
              type="checkbox"
              checked={passWithdrawalChecked}
              onChange={(e) => setPassWithdrawalChecked(e.target.checked)}
              required
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>{t.settings.withdrawalCheckbox}</span>
          </label>

          {passErr && (
            <div className="text-xs text-[var(--accent-orange)] flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{passErr}</span>
            </div>
          )}

          <button
            type="button"
            disabled={passBusy}
            onClick={handleOrderSeasonPass}
            className="btn-volt text-sm py-3 w-full sm:w-auto sm:self-start px-6"
          >
            {passBusy ? t.common.loading : t.settings.orderPaidBtn}
          </button>
        </div>

        {/* Invoices Table */}
        <div className="flex flex-col gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
          <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
            {t.ui.settings.invoicesTitle}
          </h3>
          {invoices.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">{t.ui.settings.noInvoices}</p>
          ) : (
            <div className="overflow-x-auto matrix-scroll">
              <table className="w-full text-xs text-left min-w-[480px]">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] font-mono-num text-[10px] uppercase text-[var(--text-secondary)]">
                    <th className="py-2 pr-3">{t.ui.settings.invoiceDate}</th>
                    <th className="py-2 px-2">{t.ui.settings.invoiceKind}</th>
                    <th className="py-2 px-2 text-right">{t.ui.settings.invoiceGross}</th>
                    <th className="py-2 px-2">{t.ui.settings.invoiceStatus}</th>
                    <th className="py-2 pl-2 text-right">{t.ui.settings.viewReceipt}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 font-mono-num text-[var(--text-secondary)]">
                        {formatShortDate(inv.createdAt, locale)}
                      </td>
                      <td className="py-2 px-2 text-[var(--text-primary)] font-mono-num">
                        {formatInvoiceKind(inv.kind)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num font-bold text-[var(--text-primary)]">
                        {formatMoney(inv.grossAmountCents, inv.currency, locale)}
                      </td>
                      <td className="py-2 px-2 font-mono-num uppercase text-[var(--accent-volt-text)]">
                        {formatInvoiceStatus(inv.status)}
                      </td>
                      <td className="py-2 pl-2 text-right">
                        {isSafeHttpsUrl(inv.hostedReceiptUrl) ? (
                          <a
                            href={inv.hostedReceiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--accent-volt-text)] hover:underline"
                          >
                            <span>{t.ui.settings.viewReceipt}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 2b. Solo Commitment Cashback Pass (IRON / TITANIUM / OBSIDIAN) */}
      <section id="commitment-pass" className="surface-panel p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-1 max-w-2xl">
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Target className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0" />
              <span>{t.ui.settings.commitmentTitle}</span>
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {t.ui.settings.commitmentSubtitle}
            </p>
          </div>
          {!commitmentCashbackEnabled ? (
            <span className="font-mono-num text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--accent-orange-soft)] border border-[var(--accent-orange-border)] text-[var(--accent-orange)] shrink-0">
              {t.ui.settings.commitmentGatedBadge}
            </span>
          ) : (
            <span className="font-mono-num text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--accent-volt-soft)] border border-[var(--accent-volt-border)] text-[var(--accent-volt-text)] shrink-0">
              52W · 3×/W
            </span>
          )}
        </div>

        {/* 3 Tier Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {commitmentTiers.map((tier) => {
            const active = selectedCommitmentTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => setSelectedCommitmentTier(tier.id)}
                className={cn(
                  "text-left p-4 rounded-[12px] border transition-colors cursor-pointer flex flex-col gap-2.5",
                  active
                    ? "bg-[var(--bg-elevated)] border-[var(--accent-volt-border)]"
                    : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-xs font-bold tracking-wider text-[var(--accent-volt-text)]">
                    {tier.label}
                  </span>
                  <span className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                    {t.common.inclVat}
                  </span>
                </div>
                <div className="font-mono-num text-2xl font-bold text-[var(--text-primary)]">
                  {formatMoney(tier.grossAmountCents, "EUR", locale)}
                </div>
                <dl className="flex flex-col gap-1.5 text-[11px] border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">{t.ui.settings.commitmentServiceFeeLabel}</dt>
                    <dd className="font-mono-num text-[var(--text-primary)] font-medium">
                      {formatMoney(tier.serviceFeeCents, "EUR", locale)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">{t.ui.settings.commitmentMaxCashbackLabel}</dt>
                    <dd className="font-mono-num text-[var(--accent-volt-text)] font-bold">
                      {formatMoney(tier.maxCashbackCents, "EUR", locale)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">{t.ui.settings.commitmentPerBlockLabel}</dt>
                    <dd className="font-mono-num text-[var(--text-primary)]">
                      ~{formatMoney(tier.perBlockCashbackCents, "EUR", locale)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-auto">
                  {tier.tagline[locale]}
                </p>
              </button>
            );
          })}
        </div>

        {/* Cadence selector */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 surface-elevated p-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {t.ui.settings.commitmentCadenceLabel}
            </span>
            <span className="text-[11px] text-[var(--text-secondary)]">{t.ui.settings.commitmentRulesNote}</span>
          </div>
          <div className="inline-flex rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-0.5 shrink-0 self-start sm:self-center">
            {(
              [
                { id: "year_end" as const, label: t.ui.settings.commitmentCadenceYearEnd },
                { id: "monthly_blocks" as const, label: t.ui.settings.commitmentCadenceMonthly },
              ]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!commitmentCashbackEnabled}
                onClick={() => setCommitmentCadence(opt.id)}
                className={cn(
                  "px-3 py-1.5 rounded-[8px] font-mono-num text-[11px] font-semibold transition-colors",
                  commitmentCadence === opt.id
                    ? "bg-[var(--bg-elevated)] text-[var(--accent-volt-text)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  !commitmentCashbackEnabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Gate banner OR § 312j Abs. 3 & 4 BGB Order Summary */}
        {!commitmentCashbackEnabled ? (
          <div className="surface-elevated p-4 border border-[var(--accent-orange-border)] flex flex-col gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
              <AlertTriangle className="w-4 h-4 text-[var(--accent-orange)] shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <p className="text-[var(--text-primary)] font-semibold">{t.ui.settings.commitmentGatedBadge}</p>
                <p className="leading-relaxed">{t.ui.settings.commitmentGatedNote}</p>
              </div>
            </div>
            <button
              type="button"
              disabled
              className="btn-ghost text-xs py-2.5 px-5 self-start opacity-55 cursor-not-allowed"
            >
              {t.settings.orderPaidBtn}
            </button>
          </div>
        ) : (
          activeCommitmentTier && (
            <div className="surface-elevated p-4 sm:p-5 border border-[var(--accent-volt-border)] flex flex-col gap-3">
              <h3 className="font-mono-num text-xs font-bold uppercase tracking-wider text-[var(--accent-volt-text)]">
                {t.ui.settings.commitmentOrderTitle}
              </h3>
              <dl className="flex flex-col gap-2 text-xs text-[var(--text-secondary)]">
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.selectedPlanLabel}</dt>
                  <dd className="font-mono-num text-[var(--text-primary)] font-bold">
                    {activeCommitmentTier.label}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentGrossLabel}</dt>
                  <dd className="text-right font-mono-num font-bold text-[var(--text-primary)]">
                    {formatMoney(activeCommitmentTier.grossAmountCents, "EUR", locale)}{" "}
                    <span className="font-normal text-[var(--text-secondary)]">
                      ({t.common.inclVat}, ~{formatMoney(commitmentGrossVatApproxCents, "EUR", locale)}{" "}
                      {t.settings.orderVatLabel})
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentServiceFeeLabel}</dt>
                  <dd className="text-right font-mono-num text-[var(--text-primary)]">
                    {formatMoney(commitmentPassServiceFeeCents, "EUR", locale)} (~
                    {formatMoney(commitmentFeeVatApproxCents, "EUR", locale)}{" "}
                    {t.settings.orderVatLabel})
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentMaxCashbackLabel}</dt>
                  <dd className="font-mono-num font-bold text-[var(--accent-volt-text)]">
                    {formatMoney(activeCommitmentTier.maxCashbackCents, "EUR", locale)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentCadenceLabel}</dt>
                  <dd className="text-right text-[var(--text-primary)]">
                    {commitmentCadence === "monthly_blocks"
                      ? t.ui.settings.commitmentCadenceMonthly
                      : t.ui.settings.commitmentCadenceYearEnd}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentOrderTermLabel}</dt>
                  <dd className="text-right text-[var(--text-primary)]">
                    {t.ui.settings.commitmentOrderTermValue}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t.ui.settings.commitmentOrderPartnerLabel}</dt>
                  <dd className="text-right text-[var(--text-primary)] font-medium">
                    {morProvider === "paddle"
                      ? "Paddle.com Market Limited (MoR)"
                      : morProvider === "stripe_managed"
                        ? `${operatorName} (Stripe Tax)`
                        : `${operatorName} (Self-Hosted / Mock)`}
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2 leading-relaxed">
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatMoney(activeCommitmentTier.grossAmountCents, "EUR", locale)}
                </strong>{" "}
                {t.ui.settings.commitmentGrossBreakdownNote}{" "}
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatMoney(commitmentPassServiceFeeCents, "EUR", locale)}
                </strong>
                . {t.ui.settings.commitmentOrderVatNote}
              </p>

              <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)] leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={commitmentWithdrawalChecked}
                  onChange={(e) => setCommitmentWithdrawalChecked(e.target.checked)}
                  required
                  className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
                />
                <span>{t.settings.withdrawalCheckbox}</span>
              </label>

              <button
                type="button"
                disabled={commitmentBusy}
                onClick={handleOrderCommitmentPass}
                className="btn-volt text-sm py-3 w-full sm:w-auto sm:self-start px-6"
              >
                {commitmentBusy ? t.common.loading : t.settings.orderPaidBtn}
              </button>
            </div>
          )
        )}

        {commitmentErr && (
          <div className="text-xs text-[var(--accent-orange)] flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{commitmentErr}</span>
          </div>
        )}
        {commitmentInfo && (
          <div className="surface-elevated p-3 border border-[var(--accent-orange-border)] text-xs text-[var(--text-primary)] flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-orange)]" />
            <span>{commitmentInfo}</span>
          </div>
        )}
        {commitmentMsg && (
          <div className="text-xs text-[var(--accent-volt-text)] flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{commitmentMsg}</span>
          </div>
        )}

        {/* Active / Completed Commitment Passes */}
        {commitmentPasses.length > 0 && (
          <div className="flex flex-col gap-3 pt-3 border-t border-[var(--border-subtle)]">
            <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
              {t.ui.settings.commitmentActiveTitle}
            </h3>
            <div className="flex flex-col gap-3">
              {commitmentPasses.map((pass) => {
                const claimableCents = Math.max(
                  0,
                  pass.earnedCashbackCents - pass.refundedCashbackCents
                );
                return (
                  <div
                    key={pass.id}
                    className="surface-elevated p-4 flex flex-col gap-3.5 border border-[var(--border-subtle)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]">
                          {pass.tier.toUpperCase()} ·{" "}
                          {formatMoney(pass.grossAmountCents, pass.currency, locale)}
                        </span>
                        <span
                          className={cn(
                            "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                            pass.status === "active" ||
                              pass.status === "completed_pending_payout" ||
                              pass.status === "settled"
                              ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                              : pass.status === "cancelled" || pass.status === "refunded"
                                ? "bg-[var(--accent-orange-soft)] border-[var(--accent-orange-border)] text-[var(--accent-orange)]"
                                : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                          )}
                        >
                          {getCommitmentStatusLabel(pass.status)}
                        </span>
                        <span className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                          {pass.payoutCadence === "monthly_blocks"
                            ? t.ui.settings.commitmentCadenceMonthly
                            : t.ui.settings.commitmentCadenceYearEnd}
                        </span>
                      </div>
                      {pass.pactId ? (
                        <Link
                          href={`/pacts/${pass.pactId}`}
                          className="text-xs font-semibold text-[var(--accent-volt-text)] hover:underline inline-flex items-center gap-1"
                        >
                          <span>{t.ui.settings.commitmentOpenSoloPact}</span>
                          <ExternalLink className="w-3 h-3" />
                        </Link>
                      ) : (
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          {t.ui.settings.commitmentNoLinkedPact}
                        </span>
                      )}
                    </div>

                    {/* 13-block visual progress bar (13 × 4 = 52 weeks) */}
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>{t.ui.settings.commitmentBlocksPassed}</span>
                        <span className="font-mono-num font-bold text-[var(--text-primary)]">
                          {pass.blocksPassed} / {pass.blocksTotal}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 sm:grid-cols-[repeat(13,minmax(0,1fr))] gap-1.5">
                        {pass.blockStates.map((state, idx) => (
                          <div
                            key={`${pass.id}-b-${idx}`}
                            title={`${t.ui.settings.commitmentBlockPrefix}${String(idx + 1).padStart(2, "0")}: ${
                              state === "passed"
                                ? t.ui.settings.commitmentBlockPassed
                                : state === "missed"
                                  ? t.ui.settings.commitmentBlockMissed
                                  : t.ui.settings.commitmentBlockPending
                            }`}
                            className={cn(
                              "h-7 rounded-[6px] border flex items-center justify-center font-mono-num text-[10px] font-bold",
                              state === "passed" &&
                                "bg-[var(--accent-volt)] text-[var(--accent-volt-ink)] border-[var(--accent-volt-border)]",
                              state === "missed" &&
                                "bg-[var(--accent-orange-soft)] text-[var(--accent-orange)] border-[var(--accent-orange-border)]",
                              state === "pending" &&
                                "bg-[var(--bg-canvas)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                            )}
                          >
                            {t.ui.settings.commitmentBlockPrefix}
                            {String(idx + 1).padStart(2, "0")}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Cashback accounting telemetry */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {t.ui.settings.commitmentEarnedLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--accent-volt-text)]">
                          {formatMoney(pass.earnedCashbackCents, pass.currency, locale)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {t.ui.settings.commitmentForfeitedLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--accent-orange)]">
                          {formatMoney(pass.forfeitedCents, pass.currency, locale)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {t.ui.settings.commitmentRefundedLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--text-primary)]">
                          {formatMoney(pass.refundedCashbackCents, pass.currency, locale)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {t.ui.settings.commitmentClaimableLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[var(--accent-volt-text)]">
                          {formatMoney(claimableCents, pass.currency, locale)}
                        </span>
                      </div>
                    </div>

                    {claimableCents > 0 &&
                      (pass.status === "completed_pending_payout" ||
                        pass.status === "cancelled" ||
                        (pass.status === "active" && pass.payoutCadence === "monthly_blocks")) && (
                        <button
                          type="button"
                          disabled={claimingPassId === pass.id}
                          onClick={() => handleClaimCashback(pass.id)}
                          className="btn-volt text-xs py-2 px-4 self-start"
                        >
                          {claimingPassId === pass.id
                            ? t.ui.settings.commitmentClaimingBtn
                            : `${t.ui.settings.commitmentClaimBtn} (${formatMoney(claimableCents, pass.currency, locale)})`}
                        </button>
                      )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 3. Locked-In-Mode (Payments, Stripe Connect & Regulated EU Escrow Onboarding) */}
      <section id="lim" className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
            {t.settings.limSection}
          </h2>
          {!limP2pEnabled && (
            <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[var(--accent-orange-soft)] border border-[var(--accent-orange-border)] text-[var(--accent-orange)]">
              {t.ui.pact.limGatedBadge}
            </span>
          )}
        </div>

        {/* Regulated EU Escrow Onboarding Card */}
        <div className="surface-elevated p-4 border border-[var(--border-subtle)] flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5 max-w-xl">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Shield className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0" />
                <span>{t.ui.settings.escrowTitle}</span>
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                {t.ui.settings.escrowSubtitle}
              </p>
            </div>
            <span className="font-mono-num text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
              {getEscrowProviderLabel(escrowProvider)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
              <span className="block text-[10px] text-[var(--text-secondary)]">
                {t.ui.settings.escrowProviderLabel}
              </span>
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                {getEscrowProviderLabel(escrowProvider)}
              </span>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
              <span className="block text-[10px] text-[var(--text-secondary)]">
                {t.ui.settings.escrowKycLabel}
              </span>
              <span
                className={cn(
                  "inline-block mt-0.5 font-mono-num text-[11px] font-bold px-2 py-0.5 rounded border",
                  escrowKycLevel === "regular" &&
                    "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]",
                  escrowKycLevel === "light" &&
                    "bg-[var(--accent-orange-soft)] border-[var(--accent-orange-border)] text-[var(--accent-orange)]",
                  escrowKycLevel === "none" &&
                    "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                )}
              >
                {escrowKycLevel === "regular"
                  ? t.ui.settings.escrowKycRegular
                  : escrowKycLevel === "light"
                    ? t.ui.settings.escrowKycLight
                    : t.ui.settings.escrowKycNone}
              </span>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2.5">
              <span className="block text-[10px] text-[var(--text-secondary)]">
                {t.ui.settings.escrowWalletLabel}
              </span>
              <span className="font-mono-num text-[11px] text-[var(--text-primary)] break-all">
                {escrowWalletId ?? t.ui.settings.escrowWalletMissing}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!limP2pEnabled || escrowBusy}
              onClick={handleEscrowOnboard}
              className={cn(
                limP2pEnabled ? "btn-volt" : "btn-ghost opacity-55 cursor-not-allowed",
                "text-xs py-2 px-4"
              )}
            >
              {escrowBusy ? t.ui.settings.escrowOnboardBusy : t.ui.settings.escrowOnboardBtn}
            </button>
            {!limP2pEnabled && (
              <span className="text-[11px] font-mono-num text-[var(--accent-orange)]">
                {t.ui.settings.escrowGatedNote}
              </span>
            )}
          </div>
          {escrowErr && <p className="text-xs text-[var(--accent-orange)]">{escrowErr}</p>}
          {escrowMsg && <p className="text-xs text-[var(--accent-volt-text)]">{escrowMsg}</p>}
        </div>

        {!limP2pEnabled ? (
          <div className="surface-elevated p-4 border border-[var(--accent-orange-border)] flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
            <AlertTriangle className="w-4 h-4 text-[var(--accent-orange)] shrink-0 mt-0.5" />
            <span>{t.settings.limDisabledNote}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono-num">
              <span
                className={cn(
                  "px-2.5 py-1 rounded border",
                  user.hasPaymentMethod
                    ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                    : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                )}
              >
                {user.hasPaymentMethod ? t.ui.settings.cardReady : t.ui.settings.cardNotReady}
              </span>
              <span
                className={cn(
                  "px-2.5 py-1 rounded border",
                  user.stripeConnectPayoutsEnabled
                    ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                    : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                )}
              >
                {user.stripeConnectPayoutsEnabled
                  ? t.ui.settings.payoutReady
                  : t.ui.settings.payoutPending}
              </span>
            </div>

            <StripeCardElement
              publishableKey={stripePublishableKey}
              mockMode={stripeMockMode}
              onSaved={() => router.refresh()}
            />

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={limBusy}
                onClick={handleConnectOnboard}
                className="btn-ghost text-xs py-2.5"
              >
                {t.settings.limConnectBtn}
              </button>
              {graceLedgerEntryIds.length > 0 && (
                <button
                  type="button"
                  disabled={limBusy}
                  onClick={handleRetryGrace}
                  className="btn-danger text-xs py-2.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t.ui.settings.retryGraceBtn}</span>
                </button>
              )}
            </div>
            {limErr && <p className="text-xs text-[var(--accent-orange)]">{limErr}</p>}
            {limMsg && <p className="text-xs text-[var(--accent-volt-text)]">{limMsg}</p>}
          </div>
        )}
      </section>

      {/* 4. SMS OTP & Web Push */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="surface-panel p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[var(--accent-volt-text)]" />
              <span>{t.settings.smsSection}</span>
            </h2>
            <span
              className={cn(
                "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
                user.phoneVerifiedAt
                  ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                  : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
              )}
            >
              {user.phoneVerifiedAt ? t.ui.settings.smsVerified : t.ui.settings.smsUnverified}
            </span>
          </div>
          {user.phoneNumberMasked && (
            <span className="font-mono-num text-xs text-[var(--text-secondary)]">{user.phoneNumberMasked}</span>
          )}
          <div className="flex gap-2">
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder={t.settings.phoneLabel}
              className="input-dark font-mono-num text-xs py-2"
            />
            <button
              type="button"
              onClick={handleSendPhoneOtp}
              className="btn-ghost text-xs px-3 shrink-0"
            >
              {t.settings.sendPhoneOtpBtn}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={smsCode}
              onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder={t.ui.settings.smsCodePlaceholder}
              className="input-dark font-mono-num text-xs py-2"
            />
            <button
              type="button"
              onClick={handleVerifyPhoneOtp}
              className="btn-volt text-xs px-3 shrink-0"
            >
              {t.settings.verifyPhoneOtpBtn}
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={smsAlertsEnabled}
              onChange={(e) => handleToggleSmsAlerts(e.target.checked)}
              className="accent-[var(--accent-volt-text)]"
            />
            <span>{t.settings.smsAlertsToggle}</span>
          </label>
          {smsErr && <p className="text-xs text-[var(--accent-orange)]">{smsErr}</p>}
          {smsStatus && <p className="text-xs text-[var(--accent-volt-text)]">{smsStatus}</p>}
        </div>

        <div className="surface-panel p-5 flex flex-col gap-3">
          <h2 className="font-display text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[var(--accent-volt-text)]" />
            <span>{t.settings.pushSection}</span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {vapidPublicKey ? t.settings.pushEnableBtn : t.ui.settings.pushUnavailable}
          </p>
          <div className="flex flex-wrap gap-2 mt-auto">
            <button
              type="button"
              onClick={handleSubscribePush}
              disabled={!vapidPublicKey}
              className="btn-volt text-xs py-2 px-3.5"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>{t.settings.pushEnableBtn}</span>
            </button>
            <button
              type="button"
              onClick={handleUnsubscribePush}
              className="btn-ghost text-xs py-2 px-3.5"
            >
              <BellOff className="w-3.5 h-3.5" />
              <span>{t.ui.settings.pushUnsubscribeBtn}</span>
            </button>
          </div>
          {pushErr && <p className="text-xs text-[var(--accent-orange)]">{pushErr}</p>}
          {pushStatus && <p className="text-xs text-[var(--accent-volt-text)]">{pushStatus}</p>}
        </div>
      </section>

      {/* 5. Workout Integrations */}
      <section className="surface-panel p-5 sm:p-6 flex flex-col gap-5">
        <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
          {t.settings.integrationsSection}
        </h2>

        {/* Hevy Pro */}
        <div className="surface-elevated p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-[var(--text-primary)]">{t.settings.hevyLabel}</span>
            {hevyConnected && (
              <span className="font-mono-num text-[10px] text-[var(--accent-volt-text)]">
                {t.ui.settings.hevyConnected}
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={hevyApiKey}
              onChange={(e) => setHevyApiKey(e.target.value)}
              placeholder="hevy_api_key_…"
              className="input-dark font-mono-num text-xs py-2"
            />
            <button type="button" onClick={handleSaveHevy} className="btn-volt text-xs px-4 shrink-0">
              {t.ui.settings.hevySaveBtn}
            </button>
            <button type="button" onClick={handleSyncHevy} className="btn-ghost text-xs px-4 shrink-0">
              {t.ui.settings.hevySyncBtn}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num text-[var(--text-secondary)] bg-[var(--bg-input)] px-3 py-2 rounded border border-[var(--border-subtle)]">
            <span className="truncate">{hevyWebhookUrl}</span>
            <button
              type="button"
              onClick={() => copyValue("hevy", hevyWebhookUrl)}
              className="text-[var(--accent-volt-text)] shrink-0 cursor-pointer"
            >
              {copiedKey === "hevy" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          {hevyErr && <p className="text-xs text-[var(--accent-orange)]">{hevyErr}</p>}
          {hevyMsg && <p className="text-xs text-[var(--accent-volt-text)]">{hevyMsg}</p>}
        </div>

        {/* Strava OAuth2 */}
        <div className="surface-elevated p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{t.settings.stravaLabel}</h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {stravaConnected
                ? t.ui.settings.stravaConnected
                : t.ui.settings.stravaDisconnected}
            </p>
          </div>
          <a href="/api/integrations/strava/connect" className="btn-ghost text-xs py-2 px-4">
            <Link2 className="w-3.5 h-3.5 text-[var(--accent-orange)]" />
            <span>{t.settings.stravaConnectBtn}</span>
          </a>
        </div>

        {/* Apple Health iOS Shortcut */}
        <div className="surface-elevated p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">{t.settings.appleHealthLabel}</h3>
              <p className="text-xs text-[var(--text-secondary)]">{t.settings.appleHealthDesc}</p>
            </div>
            <button type="button" onClick={handleRotateIos} className="btn-ghost text-xs py-1.5 px-3">
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.ui.settings.iosRotateBtn}</span>
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num text-[var(--text-secondary)] bg-[var(--bg-input)] px-3 py-2 rounded border border-[var(--border-subtle)]">
            <span className="truncate">{iosWebhookUrl}</span>
            <button
              type="button"
              onClick={() => copyValue("ios-url", iosWebhookUrl)}
              className="text-[var(--accent-volt-text)] shrink-0 cursor-pointer"
            >
              {copiedKey === "ios-url" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-start justify-between gap-2 bg-[var(--bg-input)] p-3 rounded border border-[var(--border-subtle)]">
            <pre className="font-mono-num text-[11px] text-[var(--text-secondary)] overflow-x-auto">
              {iosJsonSnippet}
            </pre>
            <button
              type="button"
              onClick={() => copyValue("ios-json", iosJsonSnippet)}
              className="text-[var(--accent-volt-text)] shrink-0 cursor-pointer"
              aria-label={t.common.copy}
            >
              {copiedKey === "ios-json" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* AllTrails Note */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
          <Info className="w-4 h-4 text-[var(--accent-volt-text)] shrink-0 mt-0.5" />
          <span>{t.settings.allTrailsNote}</span>
        </div>
      </section>

      {/* 6. Creator Referral Program (50% Net + Mandatory § 5a Abs. 4 UWG Disclosure [M-05]) */}
      <section className="surface-panel p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Gift className="w-4 h-4 text-[var(--accent-volt-text)]" />
            <span>{t.settings.referralSection}</span>
          </h2>
          <span className="font-mono-num text-[10px] font-bold px-2.5 py-0.5 rounded bg-[var(--accent-orange-soft)] border border-[var(--accent-orange-border)] text-[var(--accent-orange)]">
            {t.settings.referralUwgBadge}
          </span>
        </div>

        <div className="surface-elevated p-4 border border-[var(--accent-orange-border)] flex flex-col gap-1.5 text-xs">
          <p className="font-semibold text-[var(--text-primary)]">{t.settings.referralUwgDisclosure}</p>
          <p className="text-[var(--text-secondary)]">{t.ui.settings.referralTaxNote}</p>
        </div>

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.settings.referralTermsSummary}</p>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            readOnly
            value={referralUrl}
            aria-label={t.settings.referralCodeLabel}
            className="input-dark font-mono-num text-xs py-2"
          />
          <button
            type="button"
            onClick={() => copyValue("ref", referralUrl)}
            className="btn-volt text-xs px-4 shrink-0"
          >
            {copiedKey === "ref" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === "ref" ? t.common.copied : t.common.copy}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: t.settings.referralHeldLabel, value: referral.heldCents, accent: "text-[var(--text-primary)]" },
            { label: t.settings.referralPayableLabel, value: referral.payableCents, accent: "text-[var(--accent-volt-text)]" },
            { label: t.settings.referralPaidLabel, value: referral.paidCents, accent: "text-[var(--text-primary)]" },
            { label: t.ui.settings.referralRefunded, value: referral.refundedCents, accent: "text-[var(--accent-orange)]" },
          ].map((stat) => (
            <div key={stat.label} className="surface-elevated p-3">
              <span className="text-[10px] font-mono-num uppercase text-[var(--text-secondary)] block">
                {stat.label}
              </span>
              <span className={cn("font-mono-num text-lg font-bold", stat.accent)}>
                {formatMoney(stat.value, "EUR", locale)}
              </span>
            </div>
          ))}
        </div>

        {referral.heldCents + referral.payableCents + referral.paidCents + referral.refundedCents ===
          0 && (
          <p className="text-[11px] text-[var(--text-secondary)]">{t.ui.settings.referralEmpty}</p>
        )}
      </section>

      {/* 7. Privacy, Art. 9 Consents, Art. 20 Export, § 312k Cancel & Free Art. 17 Deletion */}
      <section className="surface-panel p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--accent-volt-text)]" />
            <span>{t.settings.privacySection}</span>
          </h2>
          <span
            className={cn(
              "font-mono-num text-[10px] font-bold px-2 py-0.5 rounded border",
              art9Consent
                ? "bg-[var(--accent-volt-soft)] border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]"
                : "bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
            )}
          >
            {art9Consent ? t.ui.settings.art9Active : t.ui.settings.art9Inactive}
          </span>
        </div>

        <div className="flex flex-col gap-3 text-xs text-[var(--text-primary)]">
          <label className="flex items-start gap-2.5 cursor-pointer surface-elevated p-3">
            <input
              type="checkbox"
              checked={art9Consent}
              onChange={(e) => setArt9Consent(e.target.checked)}
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>
              {t.settings.art9ConsentToggle}
              <span className="block text-[11px] text-[var(--text-secondary)] mt-1">
                {t.settings.art9RevokeHint}
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cycleRecoveryOptIn}
              onChange={(e) => setCycleRecoveryOptIn(e.target.checked)}
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>{t.warRoom.freezeFlex}</span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={publicLeaderboardOptIn}
              onChange={(e) => setPublicLeaderboardOptIn(e.target.checked)}
              className="mt-0.5 accent-[var(--accent-volt-text)] w-4 h-4 shrink-0"
            />
            <span>{t.settings.publicLeaderboardToggle}</span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={publicShameOptIn}
              onChange={(e) => setPublicShameOptIn(e.target.checked)}
              className="mt-0.5 accent-[var(--accent-orange)] w-4 h-4 shrink-0"
            />
            <span>{t.settings.publicShameToggle}</span>
          </label>

          <label
            className={cn(
              "flex items-start gap-2.5",
              publicShamePhotosEnabled ? "cursor-pointer" : "opacity-60 cursor-not-allowed"
            )}
          >
            <input
              type="checkbox"
              disabled={!publicShamePhotosEnabled}
              checked={publicShamePhotosEnabled && publicShamePhotosOptIn}
              onChange={(e) => setPublicShamePhotosOptIn(e.target.checked)}
              className="mt-0.5 accent-[var(--accent-orange)] w-4 h-4 shrink-0"
            />
            <span>
              {t.settings.publicShamePhotosToggle}
              {!publicShamePhotosEnabled && (
                <span className="block text-[11px] text-[var(--text-secondary)]">
                  {t.wallOfShame.statsOnlyNotice}
                </span>
              )}
            </span>
          </label>
        </div>

        {privacyErr && <p className="text-xs text-[var(--accent-orange)]">{privacyErr}</p>}
        {privacyMsg && <p className="text-xs text-[var(--accent-volt-text)]">{privacyMsg}</p>}

        <button
          type="button"
          onClick={handleSavePrivacy}
          className="btn-volt text-xs py-2.5 self-start"
        >
          {t.common.save}
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[var(--border-subtle)]">
          <div className="surface-elevated p-4 flex flex-col gap-2.5">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{t.settings.exportSection}</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.settings.exportDesc}</p>
            <a href="/api/account/export" className="btn-ghost text-xs py-2 self-start mt-auto">
              <Download className="w-3.5 h-3.5" />
              <span>{t.settings.exportBtn}</span>
            </a>
          </div>

          <div className="surface-elevated p-4 flex flex-col gap-2.5">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{t.settings.cancelSection}</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.settings.cancelDesc}</p>
            <Link href="/cancel" className="btn-danger text-xs py-2 self-start mt-auto">
              <FileWarning className="w-3.5 h-3.5" />
              <span>{t.settings.cancelLinkBtn}</span>
            </Link>
          </div>
        </div>

        {/* Free Art. 17 GDPR Account Deletion [K-05] */}
        <div className="rounded-[12px] border border-[var(--accent-orange-border)] bg-[var(--accent-orange-soft)] p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-[var(--accent-orange)]" />
              <span>{t.settings.deleteSection}</span>
            </h3>
            <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded bg-[var(--accent-volt-soft)] border border-[var(--accent-volt-border)] text-[var(--accent-volt-text)]">
              {t.ui.settings.deleteFeeZero}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.settings.deleteDesc}</p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={deletePhrase}
              onChange={(e) => setDeletePhrase(e.target.value)}
              placeholder={expectedDeleteWord}
              aria-label={t.settings.deleteConfirmLabel}
              className="input-dark font-mono-num text-xs py-2 sm:w-56"
            />
            <button
              type="button"
              disabled={deleteBusy}
              onClick={handleDeleteAccount}
              className="btn-danger text-xs py-2 px-4"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deleteBusy ? t.common.loading : t.settings.deleteBtn}</span>
            </button>
          </div>
          {deleteErr && <p className="text-xs text-[var(--accent-orange)]">{deleteErr}</p>}
        </div>
      </section>
    </div>
  );
}
