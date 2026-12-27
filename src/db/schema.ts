import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type LocaleCode = "en" | "de";
export type StakeMode = "ez_mode" | "locked_in_mode";
export type PactStatus = "recruiting" | "active" | "completed" | "cancelled";
export type PayoutRule = "low_miss_split" | "tie_breaker_workouts" | "group_pot" | "charity";
export type PresetId = "lockdin_fr" | "standard_pact" | "crew_pot" | "sprint_90" | "custom";
export type CheckInSource = "photo" | "hevy" | "strava" | "ios_shortcut" | "manual";
export type WorkoutCategory =
  | "gym"
  | "cardio"
  | "pilates"
  | "yoga"
  | "hike"
  | "climb"
  | "racket"
  | "swim"
  | "dance"
  | "home";
export type WorkoutStatus =
  | "verified"
  | "pending_photo"
  | "pending_approval"
  | "disputed"
  | "voided";
export type MemberRole = "creator" | "member";
export type MemberStatus = "invited" | "signed" | "active" | "defaulted" | "withdrawn";
export type OtpPurpose = "password_reset" | "phone_verify";
export type FreezeType = "vacation" | "sick_vote" | "medical_hold" | "sick_credit" | "flex";
export type FreezeStatus = "pending" | "approved" | "rejected";
export type CycleFlexMode = "reduce_target" | "shift_week";
export type MakeUpCreditStatus = "open" | "made_up" | "expired_penalty";
export type LedgerEntryType =
  | "weekly_penalty"
  | "lim_monthly_charge"
  | "platform_fee"
  | "payout"
  | "refund"
  | "dispute_clawback"
  | "ez_settlement";
export type LedgerStatus =
  | "pending"
  | "settled"
  | "grace_period"
  | "defaulted"
  | "refunded"
  | "disputed"
  | "failed";
export type EzSettlementStatus = "pending_confirmation" | "confirmed" | "declined";
export type CheckpointType = "day_1" | "monthly" | "day_end";
export type ModerationStatus = "ok" | "reported" | "removed";
export type IntegrationProvider = "hevy" | "strava" | "ios_shortcut";
export type SeasonPassTier = "none" | "solo" | "group";
export type SeasonPassProvider = "paddle" | "stripe_managed" | "mock";
export type SmsPurpose = "otp" | "urgency_alert" | "grace_warning";
export type EmailTemplate =
  | "contract_confirmation"
  | "season_pass_confirmation"
  | "commitment_pass_confirmation"
  | "grace_warning"
  | "password_reset"
  | "cancellation_confirmation";
export type InvoiceProvider = "paddle" | "stripe_managed" | "stripe_lim_fee" | "mock";
export type InvoiceKind =
  | "season_pass_solo"
  | "season_pass_group"
  | "lim_service_fee"
  | "commitment_pass_iron"
  | "commitment_pass_titanium"
  | "commitment_pass_obsidian";
export type InvoiceStatus = "paid" | "refunded" | "disputed";
export type ReferralCommissionStatus = "held" | "payable" | "paid" | "refunded";
export type OrderType =
  | "season_pass_solo"
  | "season_pass_group"
  | "lim_pact_create"
  | "lim_pact_join"
  | "commitment_pass_iron"
  | "commitment_pass_titanium"
  | "commitment_pass_obsidian";
export type ContractType =
  | "season_pass"
  | "lim_pact"
  | "account_membership"
  | "commitment_pass";
export type EscrowProvider = "mangopay" | "lemonway" | "stripe" | "mock";
export type EscrowKycLevel = "none" | "light" | "regular";
export type CommitmentTier = "iron" | "titanium" | "obsidian";
export type CommitmentPayoutCadence = "monthly_blocks" | "year_end";
export type CommitmentPassStatus =
  | "pending_payment"
  | "active"
  | "completed_pending_payout"
  | "settled"
  | "cancelled"
  | "refunded";
export type CommitmentCashbackEventType =
  | "block_passed"
  | "block_missed"
  | "cashback_payout"
  | "clawback";
export type CommitmentCashbackEventStatus = "pending" | "settled" | "failed";

export interface PactRules {
  allowedSources: CheckInSource[];
  allowedCategories?: WorkoutCategory[];
  requirePhotoWithApiSync: boolean;
  requireDay1MirrorPhoto: boolean;
  enableMonthlyMirrorCheckpoints: boolean;
  minDurationMinutes: number;
  maxWorkoutsPerDay: number;
  peerVetoWindowHours: number;
  peerVetoThresholdPct: number;
  manualRequiresApproval: boolean;
  annualFreezeAllowance: number;
  allowSickVote: boolean;
  sickVoteThresholdPct: number;
  /** LIM payment grace window in hours: strictly 168h (7d) to 336h (14d). */
  gracePeriodHours: number;
  limBillingCadence: "monthly";
  charityName?: string;
  /** Server-stamped LIM fee pct (0..25), never trusted from client payload. */
  platformFeePct: number;
  /** Contractual drop-off penalty removed (§ 309 Nr. 5/6 BGB); always 0. */
  dropOffFeeCents: 0;
  /** Monthly maximum penalty cap in integer cents (€10–€1000). */
  maxMonthlyPenaltyCents: number;
  allowIndividualTargets: boolean;
  minWorkoutsPerWeek: number;
  maxWorkoutsPerWeek: number;
  makeUpWindowWeeks: number;
  maxExtraMakeUpPerWeek: number;
  allowHalfCreditWorkouts: boolean;
  maxHalfCreditsPerWeek: number;
  sickDaysPerYear: number;
  allowCycleRecoveryFlex: boolean;
  monthlyFlexCredits: number;
  cycleFlexMode: CycleFlexMode;
  dedupWindowMinutes: number;
  allowLateGraceProofHours: number;
  teamLeaderboardOptInDefault: boolean;
}

export interface WorkoutExerciseSummary {
  name: string;
  sets: number;
  topWeightKg: number;
  totalVolumeKg: number;
}

export interface WorkoutMetrics {
  durationMinutes?: number;
  distanceMeters?: number;
  calories?: number;
  exerciseCount?: number;
  setCount?: number;
  totalVolumeKg?: number;
  topLiftKg?: number;
  topLiftName?: string;
  exercises?: WorkoutExerciseSummary[];
  workoutType?: string;
  externalUrl?: string;
  mergedSources?: CheckInSource[];
}

export interface LedgerMetadata {
  weekIndex?: number;
  missedWorkouts?: number;
  missedUnits?: number;
  billingMonth?: string;
  underlyingEntryIds?: string[];
  mockPayment?: boolean;
  failureCode?: string;
  disputeId?: string;
  refundId?: string;
  note?: string;
}

export interface ActivityPayload {
  message?: string;
  weekIndex?: number;
  workoutId?: string;
  source?: CheckInSource;
  amountCents?: number;
  currency?: string;
  status?: string;
  [key: string]: string | number | boolean | null | undefined;
}

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull().unique(),
    normalizedEmail: text("normalized_email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    avatarInitials: text("avatar_initials").notNull(),
    timezone: text("timezone").notNull().default("Europe/Berlin"),
    timezoneChangedAt: timestamp("timezone_changed_at", { withTimezone: true }),
    locale: text("locale").$type<LocaleCode>().notNull().default("en"),
    age18ConfirmedAt: timestamp("age_18_confirmed_at", { withTimezone: true }),
    termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
    termsVersion: text("terms_version"),
    privacyAcceptedAt: timestamp("privacy_accepted_at", { withTimezone: true }),
    art9ConsentAt: timestamp("art_9_consent_at", { withTimezone: true }),
    art9ConsentRevokedAt: timestamp("art_9_consent_revoked_at", { withTimezone: true }),
    cycleRecoveryOptIn: boolean("cycle_recovery_opt_in").notNull().default(false),
    publicLeaderboardOptIn: boolean("public_leaderboard_opt_in").notNull().default(false),
    publicShameOptIn: boolean("public_shame_opt_in").notNull().default(false),
    publicShamePhotosOptIn: boolean("public_shame_photos_opt_in").notNull().default(false),
    paypalMeHandle: text("paypal_me_handle"),
    phoneNumber: text("phone_number"),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    smsAlertsEnabled: boolean("sms_alerts_enabled").notNull().default(false),
    stripeCustomerId: text("stripe_customer_id"),
    stripeDefaultPaymentMethodId: text("stripe_default_payment_method_id"),
    stripeCardFingerprint: text("stripe_card_fingerprint"),
    stripeConnectAccountId: text("stripe_connect_account_id"),
    stripeConnectPayoutsEnabled: boolean("stripe_connect_payouts_enabled")
      .notNull()
      .default(false),
    escrowProvider: text("escrow_provider").$type<EscrowProvider>(),
    escrowUserId: text("escrow_user_id"),
    escrowWalletId: text("escrow_wallet_id"),
    escrowKycLevel: text("escrow_kyc_level").$type<EscrowKycLevel>().default("none"),
    escrowBankAccountId: text("escrow_bank_account_id"),
    seasonPassTier: text("season_pass_tier").$type<SeasonPassTier>().notNull().default("none"),
    seasonPassExpiresAt: timestamp("season_pass_expires_at", { withTimezone: true }),
    seasonPassProvider: text("season_pass_provider").$type<SeasonPassProvider>(),
    seasonPassExternalId: text("season_pass_external_id"),
    referredByUserId: uuid("referred_by_user_id"),
    referredByCode: text("referred_by_code"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("users_normalized_email_idx").on(t.normalizedEmail),
    index("users_stripe_card_fp_idx").on(t.stripeCardFingerprint),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    userAgent: text("user_agent"),
    ipHash: text("ip_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)]
);

export const otpCodes = pgTable(
  "otp_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose").$type<OtpPurpose>().notNull(),
    target: text("target").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("otp_codes_target_purpose_created_idx").on(t.target, t.purpose, t.createdAt),
    check("otp_codes_attempts_non_negative", sql`${t.attempts} >= 0`),
  ]
);

/**
 * Persistent PostgreSQL-backed rate limiter ([H-06]) safe across restarts and multi-instance replicas.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("rate_limits_reset_at_idx").on(t.resetAt),
    check("rate_limits_count_non_negative", sql`${t.count} >= 0`),
  ]
);

export const pacts = pgTable(
  "pacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    creatorId: uuid("creator_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    presetId: text("preset_id").$type<PresetId>().notNull().default("standard_pact"),
    stakeMode: text("stake_mode").$type<StakeMode>().notNull().default("ez_mode"),
    payoutRule: text("payout_rule").$type<PayoutRule>().notNull().default("low_miss_split"),
    status: text("status").$type<PactStatus>().notNull().default("recruiting"),
    durationWeeks: integer("duration_weeks").notNull(),
    workoutsPerWeek: integer("workouts_per_week").notNull(),
    penaltyCents: integer("penalty_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    startDate: text("start_date").notNull(),
    rulesJson: jsonb("rules_json").$type<PactRules>().notNull(),
    rulesHash: text("rules_hash").notNull(),
    inviteCode: text("invite_code").notNull().unique(),
    fundedByGroupPassOwnerId: uuid("funded_by_group_pass_owner_id"),
    escrowPotWalletId: text("escrow_pot_wallet_id"),
    teamLeaderboardOptIn: boolean("team_leaderboard_opt_in").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("pacts_creator_idx").on(t.creatorId),
    index("pacts_status_idx").on(t.status),
    check("pacts_penalty_non_negative", sql`${t.penaltyCents} >= 0`),
    check("pacts_duration_positive", sql`${t.durationWeeks} > 0`),
    check("pacts_workouts_per_week_positive", sql`${t.workoutsPerWeek} > 0`),
  ]
);

export const pactMembers = pgTable(
  "pact_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<MemberRole>().notNull().default("member"),
    status: text("status").$type<MemberStatus>().notNull().default("invited"),
    targetWorkoutsPerWeek: integer("target_workouts_per_week").notNull(),
    signedRulesHash: text("signed_rules_hash"),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    limPaymentReady: boolean("lim_payment_ready").notNull().default(false),
    freezesUsed: integer("freezes_used").notNull().default(0),
    sickCreditsAllowance: integer("sick_credits_allowance").notNull().default(0),
    sickCreditsUsed: integer("sick_credits_used").notNull().default(0),
    day1MirrorUploaded: boolean("day1_mirror_uploaded").notNull().default(false),
    /** Unanimous team opt-in required before displaying pact on public leaderboard ([M-04]). */
    teamLeaderboardConsent: boolean("team_leaderboard_consent").notNull().default(false),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("pact_members_pact_user_uidx").on(t.pactId, t.userId),
    index("pact_members_user_idx").on(t.userId),
    check("pact_members_target_positive", sql`${t.targetWorkoutsPerWeek} > 0`),
  ]
);

export const workouts = pgTable(
  "workouts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekIndex: integer("week_index").notNull(),
    localDate: text("local_date").notNull(),
    performedAt: timestamp("performed_at", { withTimezone: true }).notNull(),
    source: text("source").$type<CheckInSource>().notNull(),
    workoutCategory: text("workout_category").$type<WorkoutCategory>().notNull().default("gym"),
    /** Integer half-units: 2 = 1.0 full workout, 1 = 0.5 credit, 0 = none. */
    creditUnits: integer("credit_units").notNull().default(2),
    externalId: text("external_id"),
    title: text("title").notNull(),
    note: text("note"),
    durationMinutes: integer("duration_minutes").notNull().default(45),
    photoStorageKey: text("photo_storage_key"),
    photoSha256: text("photo_sha256"),
    metricsJson: jsonb("metrics_json").$type<WorkoutMetrics>(),
    status: text("status").$type<WorkoutStatus>().notNull().default("verified"),
    lateGraceProof: boolean("late_grace_proof").notNull().default(false),
    appealNote: text("appeal_note"),
    appealedAt: timestamp("appealed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("workouts_pact_source_external_uidx")
      .on(t.pactId, t.source, t.externalId)
      .where(sql`${t.externalId} IS NOT NULL`),
    uniqueIndex("workouts_pact_photo_sha256_uidx")
      .on(t.pactId, t.photoSha256)
      .where(sql`${t.photoSha256} IS NOT NULL`),
    index("workouts_pact_user_week_idx").on(t.pactId, t.userId, t.weekIndex),
    check("workouts_credit_units_range", sql`${t.creditUnits} >= 0 AND ${t.creditUnits} <= 2`),
    check("workouts_duration_non_negative", sql`${t.durationMinutes} >= 0`),
  ]
);

export const workoutVotes = pgTable(
  "workout_votes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    voterId: uuid("voter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    vote: text("vote").$type<"approve" | "veto">().notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("workout_votes_workout_voter_uidx").on(t.workoutId, t.voterId)]
);

export const freezeRequests = pgTable(
  "freeze_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** NOTE: "flex" and "sick_credit" MUST remain indistinguishable in peer responses (Art. 9 GDPR). */
    type: text("type").$type<FreezeType>().notNull(),
    weekIndex: integer("week_index").notNull(),
    durationWeeks: integer("duration_weeks").notNull().default(1),
    reason: text("reason"),
    status: text("status").$type<FreezeStatus>().notNull().default("pending"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("freeze_requests_pact_user_week_idx").on(t.pactId, t.userId, t.weekIndex),
    check("freeze_requests_duration_positive", sql`${t.durationWeeks} > 0`),
  ]
);

export const freezeVotes = pgTable(
  "freeze_votes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    freezeRequestId: uuid("freeze_request_id")
      .notNull()
      .references(() => freezeRequests.id, { onDelete: "cascade" }),
    voterId: uuid("voter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    vote: text("vote").$type<"approve" | "reject">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("freeze_votes_request_voter_uidx").on(t.freezeRequestId, t.voterId)]
);

export const weeklyEvaluations = pgTable(
  "weekly_evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekIndex: integer("week_index").notNull(),
    targetWorkouts: integer("target_workouts").notNull(),
    completedWorkouts: integer("completed_workouts").notNull(),
    completedUnits: integer("completed_units").notNull().default(0),
    missedWorkouts: integer("missed_workouts").notNull(),
    missedUnits: integer("missed_units").notNull().default(0),
    penaltyCents: integer("penalty_cents").notNull().default(0),
    freezeApplied: boolean("freeze_applied").notNull().default(false),
    flexApplied: boolean("flex_applied").notNull().default(false),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("weekly_evaluations_pact_user_week_uidx").on(t.pactId, t.userId, t.weekIndex),
    check("weekly_evaluations_penalty_non_negative", sql`${t.penaltyCents} >= 0`),
  ]
);

export const makeUpCredits = pgTable(
  "make_up_credits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sourceWeekIndex: integer("source_week_index").notNull(),
    expiresAfterWeekIndex: integer("expires_after_week_index").notNull(),
    creditUnits: integer("credit_units").notNull(),
    status: text("status").$type<MakeUpCreditStatus>().notNull().default("open"),
    resolvedWeekIndex: integer("resolved_week_index"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("make_up_credits_pact_user_status_idx").on(t.pactId, t.userId, t.status),
    check("make_up_credits_units_positive", sql`${t.creditUnits} > 0`),
  ]
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<LedgerEntryType>().notNull(),
    /** Positive integer cents total for this ledger line item. */
    amountCents: integer("amount_cents").notNull(),
    /** Separates settled principal from service fees for the K-01 realized-pot invariant. */
    principalAmountCents: integer("principal_amount_cents").notNull().default(0),
    feeAmountCents: integer("fee_amount_cents").notNull().default(0),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").$type<LedgerStatus>().notNull(),
    billingMonth: text("billing_month"),
    graceDeadlineAt: timestamp("grace_deadline_at", { withTimezone: true }),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeTransferId: text("stripe_transfer_id"),
    externalRef: text("external_ref"),
    metaJson: jsonb("meta_json").$type<LedgerMetadata>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("ledger_entries_pact_external_ref_uidx")
      .on(t.pactId, t.externalRef)
      .where(sql`${t.externalRef} IS NOT NULL`),
    // CRITICAL [K-01]: Guarantees at most one payout entry per member per pact.
    uniqueIndex("ledger_entries_pact_user_payout_uidx")
      .on(t.pactId, t.userId)
      .where(sql`${t.type} = 'payout'`),
    index("ledger_entries_pact_type_status_idx").on(t.pactId, t.type, t.status),
    index("ledger_entries_user_idx").on(t.userId),
    check("ledger_entries_amount_non_negative", sql`${t.amountCents} >= 0`),
    check("ledger_entries_principal_non_negative", sql`${t.principalAmountCents} >= 0`),
    check("ledger_entries_fee_non_negative", sql`${t.feeAmountCents} >= 0`),
  ]
);

export const ezSettlements = pgTable(
  "ez_settlements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    fromUserId: uuid("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toUserId: uuid("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    status: text("status")
      .$type<EzSettlementStatus>()
      .notNull()
      .default("pending_confirmation"),
    /** Private to sender/recipient only; never broadcast to pact activity feed. */
    declineReason: text("decline_reason"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("ez_settlements_pact_idx").on(t.pactId),
    check("ez_settlements_amount_positive", sql`${t.amountCents} > 0`),
  ]
);

export const mirrorSnapshots = pgTable(
  "mirror_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    checkpointType: text("checkpoint_type").$type<CheckpointType>().notNull(),
    /** 0 = day_1, 1..12 = monthly checkpoints, 99 = day_end. */
    monthNumber: integer("month_number").notNull(),
    storageKey: text("storage_key").notNull(),
    sha256: text("sha256").notNull(),
    isPublicShame: boolean("is_public_shame").notNull().default(false),
    moderationStatus: text("moderation_status").$type<ModerationStatus>().notNull().default("ok"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("mirror_snapshots_pact_user_month_uidx").on(t.pactId, t.userId, t.monthNumber)]
);

export const shameReports = pgTable(
  "shame_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => mirrorSnapshots.id, { onDelete: "cascade" }),
    reporterUserId: uuid("reporter_user_id"),
    reporterIpHash: text("reporter_ip_hash").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("shame_reports_snapshot_idx").on(t.snapshotId)]
);

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").$type<IntegrationProvider>().notNull(),
    encryptedCredentials: text("encrypted_credentials"),
    webhookToken: text("webhook_token").unique(),
    externalAthleteId: text("external_athlete_id"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("integrations_user_provider_uidx").on(t.userId, t.provider)]
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)]
);

export const smsLogs = pgTable(
  "sms_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    toNumber: text("to_number").notNull(),
    /** Preserves per-phone rate-limit history even after Art. 17 GDPR erasure. */
    toNumberHash: text("to_number_hash").notNull(),
    purpose: text("purpose").$type<SmsPurpose>().notNull(),
    provider: text("provider").notNull(),
    status: text("status").notNull(),
    providerMessageId: text("provider_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("sms_logs_number_hash_created_idx").on(t.toNumberHash, t.createdAt),
    index("sms_logs_created_idx").on(t.createdAt),
  ]
);

export const emailLogs = pgTable(
  "email_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    toEmail: text("to_email").notNull(),
    template: text("template").$type<EmailTemplate>().notNull(),
    subject: text("subject").notNull(),
    provider: text("provider").notNull(),
    status: text("status").notNull(),
    /** SHA-256 proof of durable-medium confirmation delivery (§ 312f Abs. 2 BGB). */
    bodyHash: text("body_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("email_logs_user_created_idx").on(t.userId, t.createdAt)]
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    provider: text("provider").$type<InvoiceProvider>().notNull(),
    externalId: text("external_id").notNull(),
    kind: text("kind").$type<InvoiceKind>().notNull(),
    grossAmountCents: integer("gross_amount_cents").notNull(),
    vatAmountCents: integer("vat_amount_cents").notNull(),
    morFeeCents: integer("mor_fee_cents").notNull().default(0),
    netAmountCents: integer("net_amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").$type<InvoiceStatus>().notNull(),
    /** Links to Paddle/MoR receipt URL so we never emit duplicate § 14c UStG invoices. */
    hostedReceiptUrl: text("hosted_receipt_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // CRITICAL [K-08]: Idempotent webhook ingestion per provider invoice ID.
    uniqueIndex("invoices_provider_external_id_uidx").on(t.provider, t.externalId),
    index("invoices_user_idx").on(t.userId),
    check("invoices_gross_non_negative", sql`${t.grossAmountCents} >= 0`),
    check("invoices_vat_non_negative", sql`${t.vatAmountCents} >= 0`),
    check("invoices_mor_fee_non_negative", sql`${t.morFeeCents} >= 0`),
    check("invoices_net_non_negative", sql`${t.netAmountCents} >= 0`),
  ]
);

export const groupPassGuests = pgTable(
  "group_pass_guests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    passOwnerId: uuid("pass_owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    passExternalId: text("pass_external_id").notNull(),
    guestUserId: uuid("guest_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    firstPactId: uuid("first_pact_id").references(() => pacts.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // CRITICAL [H-08]: Enforces max 8 unique guests per Group Pass period transactionally.
    uniqueIndex("group_pass_guests_owner_pass_guest_uidx").on(
      t.passOwnerId,
      t.passExternalId,
      t.guestUserId
    ),
    index("group_pass_guests_owner_pass_idx").on(t.passOwnerId, t.passExternalId),
  ]
);

export const referralCodes = pgTable(
  "referral_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("referral_codes_user_uidx").on(t.userId)]
);

export const referralCommissions = pgTable(
  "referral_commissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    referrerUserId: uuid("referrer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    referredUserId: uuid("referred_user_id").references(() => users.id, { onDelete: "set null" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    grossAmountCents: integer("gross_amount_cents").notNull(),
    /** True net after VAT and MoR fee; 0% commission on penalty pots. */
    netBasisCents: integer("net_basis_cents").notNull(),
    commissionCents: integer("commission_cents").notNull(),
    status: text("status").$type<ReferralCommissionStatus>().notNull().default("held"),
    holdUntilAt: timestamp("hold_until_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("referral_commissions_invoice_uidx").on(t.invoiceId),
    index("referral_commissions_referrer_status_idx").on(t.referrerUserId, t.status),
    check("referral_commissions_commission_non_negative", sql`${t.commissionCents} >= 0`),
  ]
);

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    orderType: text("order_type").$type<OrderType>().notNull(),
    pactId: uuid("pact_id"),
    grossPriceCents: integer("gross_price_cents").notNull(),
    feePct: integer("fee_pct").notNull().default(0),
    monthlyCapCents: integer("monthly_cap_cents").notNull().default(0),
    currency: text("currency").notNull().default("EUR"),
    /** Exact § 312j Abs. 3 BGB payment CTA text presented to and clicked by the consumer. */
    ctaLabel: text("cta_label").notNull(),
    /** Explicit § 356 Abs. 4 BGB early-performance / withdrawal-loss consent checkbox. */
    withdrawalConsentChecked: boolean("withdrawal_consent_checked").notNull().default(false),
    rulesHash: text("rules_hash"),
    ipHash: text("ip_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("order_confirmations_user_idx").on(t.userId),
    check("order_confirmations_gross_non_negative", sql`${t.grossPriceCents} >= 0`),
  ]
);

/**
 * § 312k BGB consumer cancellation log ("Verträge kündigen").
 */
export const contractCancellations = pgTable(
  "contract_cancellations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    email: text("email").notNull(),
    contractType: text("contract_type").$type<ContractType>().notNull(),
    contractRef: text("contract_ref"),
    reason: text("reason"),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
    confirmationEmailId: uuid("confirmation_email_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("contract_cancellations_user_idx").on(t.userId)]
);

export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pactId: uuid("pact_id")
      .notNull()
      .references(() => pacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    payloadJson: jsonb("payload_json").$type<ActivityPayload>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("activity_events_pact_created_idx").on(t.pactId, t.createdAt)]
);

export const commitmentPasses = pgTable(
  "commitment_passes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    pactId: uuid("pact_id").references(() => pacts.id, { onDelete: "set null" }),
    tier: text("tier").$type<CommitmentTier>().notNull(),
    grossAmountCents: integer("gross_amount_cents").notNull(),
    serviceFeeCents: integer("service_fee_cents").notNull(),
    maxCashbackCents: integer("max_cashback_cents").notNull(),
    earnedCashbackCents: integer("earned_cashback_cents").notNull().default(0),
    forfeitedCents: integer("forfeited_cents").notNull().default(0),
    refundedCashbackCents: integer("refunded_cashback_cents").notNull().default(0),
    payoutCadence: text("payout_cadence")
      .$type<CommitmentPayoutCadence>()
      .notNull()
      .default("year_end"),
    minWorkoutsPerWeek: integer("min_workouts_per_week").notNull().default(3),
    durationWeeks: integer("duration_weeks").notNull().default(52),
    blocksTotal: integer("blocks_total").notNull().default(13),
    blocksPassed: integer("blocks_passed").notNull().default(0),
    blocksEvaluated: integer("blocks_evaluated").notNull().default(0),
    status: text("status")
      .$type<CommitmentPassStatus>()
      .notNull()
      .default("pending_payment"),
    provider: text("provider").notNull(),
    externalPaymentId: text("external_payment_id"),
    currency: text("currency").notNull().default("EUR"),
    rulesHash: text("rules_hash").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("commitment_passes_provider_ext_pay_uidx")
      .on(t.provider, t.externalPaymentId)
      .where(sql`${t.externalPaymentId} IS NOT NULL`),
    index("commitment_passes_user_idx").on(t.userId),
    index("commitment_passes_status_idx").on(t.status),
    index("commitment_passes_pact_idx").on(t.pactId),
    check("commitment_passes_gross_gte_fee", sql`${t.grossAmountCents} >= ${t.serviceFeeCents}`),
    check("commitment_passes_fee_non_negative", sql`${t.serviceFeeCents} >= 0`),
    check(
      "commitment_passes_max_cb_eq",
      sql`${t.maxCashbackCents} = ${t.grossAmountCents} - ${t.serviceFeeCents}`
    ),
    check("commitment_passes_min_workouts_gte_3", sql`${t.minWorkoutsPerWeek} >= 3`),
    check("commitment_passes_earned_non_negative", sql`${t.earnedCashbackCents} >= 0`),
    check("commitment_passes_forfeited_non_negative", sql`${t.forfeitedCents} >= 0`),
    check("commitment_passes_refunded_non_negative", sql`${t.refundedCashbackCents} >= 0`),
    check(
      "commitment_passes_earned_lte_max",
      sql`${t.earnedCashbackCents} <= ${t.maxCashbackCents}`
    ),
    check(
      "commitment_passes_refunded_lte_earned",
      sql`${t.refundedCashbackCents} <= ${t.earnedCashbackCents}`
    ),
    check(
      "commitment_passes_earned_plus_forfeited_lte_max",
      sql`${t.earnedCashbackCents} + ${t.forfeitedCents} <= ${t.maxCashbackCents}`
    ),
    check("commitment_passes_blocks_total_positive", sql`${t.blocksTotal} > 0`),
    check("commitment_passes_blocks_passed_non_neg", sql`${t.blocksPassed} >= 0`),
    check("commitment_passes_blocks_passed_lte_eval", sql`${t.blocksPassed} <= ${t.blocksEvaluated}`),
    check("commitment_passes_blocks_eval_lte_total", sql`${t.blocksEvaluated} <= ${t.blocksTotal}`),
  ]
);

export const commitmentCashbackEvents = pgTable(
  "commitment_cashback_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    commitmentPassId: uuid("commitment_pass_id")
      .notNull()
      .references(() => commitmentPasses.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockIndex: integer("block_index").notNull(),
    eventType: text("event_type").$type<CommitmentCashbackEventType>().notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status")
      .$type<CommitmentCashbackEventStatus>()
      .notNull()
      .default("settled"),
    externalRef: text("external_ref").notNull(),
    metaJson: jsonb("meta_json").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("commitment_cb_events_pass_ext_ref_uidx").on(
      t.commitmentPassId,
      t.externalRef
    ),
    index("commitment_cb_events_user_idx").on(t.userId),
    check("commitment_cb_events_amount_non_negative", sql`${t.amountCents} >= 0`),
    check("commitment_cb_events_block_non_negative", sql`${t.blockIndex} >= 0`),
  ]
);

export const escrowWebhookEvents = pgTable(
  "escrow_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").$type<EscrowProvider>().notNull(),
    externalEventId: text("external_event_id").notNull(),
    eventType: text("event_type").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("escrow_webhook_events_prov_ext_uidx").on(t.provider, t.externalEventId),
  ]
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type OtpCode = typeof otpCodes.$inferSelect;
export type RateLimit = typeof rateLimits.$inferSelect;
export type Pact = typeof pacts.$inferSelect;
export type PactMember = typeof pactMembers.$inferSelect;
export type Workout = typeof workouts.$inferSelect;
export type WorkoutVote = typeof workoutVotes.$inferSelect;
export type FreezeRequest = typeof freezeRequests.$inferSelect;
export type FreezeVote = typeof freezeVotes.$inferSelect;
export type WeeklyEvaluation = typeof weeklyEvaluations.$inferSelect;
export type MakeUpCredit = typeof makeUpCredits.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type EzSettlement = typeof ezSettlements.$inferSelect;
export type MirrorSnapshot = typeof mirrorSnapshots.$inferSelect;
export type ShameReport = typeof shameReports.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type SmsLog = typeof smsLogs.$inferSelect;
export type EmailLog = typeof emailLogs.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type GroupPassGuest = typeof groupPassGuests.$inferSelect;
export type ReferralCode = typeof referralCodes.$inferSelect;
export type ReferralCommission = typeof referralCommissions.$inferSelect;
export type OrderConfirmation = typeof orderConfirmations.$inferSelect;
export type ContractCancellation = typeof contractCancellations.$inferSelect;
export type ActivityEvent = typeof activityEvents.$inferSelect;
export type CommitmentPass = typeof commitmentPasses.$inferSelect;
export type CommitmentCashbackEvent = typeof commitmentCashbackEvents.$inferSelect;
export type EscrowWebhookEvent = typeof escrowWebhookEvents.$inferSelect;
