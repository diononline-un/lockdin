import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import {
  activityEvents,
  ledgerEntries,
  pactMembers,
  pacts,
  users,
  weeklyEvaluations,
  workouts,
} from "./schema";
import { hashPassword, normalizeEmailForDedup, sha256Hex } from "../lib/crypto";
import {
  computeSickCreditsAllowance,
  getPresetById,
  stampServerPactRules,
} from "../lib/presets";

const TERMS_VERSION = "2026-01";
const DEMO_INVITE_CODE = "LOCK2027";

function getWeekStartDateIso(startDate: string, weekIndex: number): string {
  const baseMs = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const weekStartMs = baseMs + weekIndex * 7 * 24 * 60 * 60 * 1000;
  return new Date(weekStartMs).toISOString().slice(0, 10);
}

async function seed(): Promise<void> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error(
      "Refusing to run demo seed in production. Set ALLOW_DEMO_SEED=true only if explicitly intended."
    );
  }

  console.log("[LOCKDIN] Seeding idempotent dev demo data...");

  const passwordHash = await hashPassword("lockdin123");
  const now = new Date();

  const ensureUser = async (input: {
    email: string;
    displayName: string;
    avatarInitials: string;
    paypalMeHandle: string;
  }) => {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);
    if (existing.length > 0) {
      return existing[0];
    }

    const [created] = await db
      .insert(users)
      .values({
        email: input.email,
        normalizedEmail: normalizeEmailForDedup(input.email),
        passwordHash,
        displayName: input.displayName,
        avatarInitials: input.avatarInitials,
        timezone: "Europe/Berlin",
        locale: "en",
        age18ConfirmedAt: now,
        termsAcceptedAt: now,
        termsVersion: TERMS_VERSION,
        privacyAcceptedAt: now,
        paypalMeHandle: input.paypalMeHandle,
      })
      .returning();

    return created;
  };

  const alex = await ensureUser({
    email: "alex@lockdin.local",
    displayName: "Alex",
    avatarInitials: "AL",
    paypalMeHandle: "alexlifts",
  });

  const marco = await ensureUser({
    email: "marco@lockdin.local",
    displayName: "Marco",
    avatarInitials: "MA",
    paypalMeHandle: "marcoiron",
  });

  const existingPact = await db
    .select()
    .from(pacts)
    .where(eq(pacts.inviteCode, DEMO_INVITE_CODE))
    .limit(1);

  if (existingPact.length > 0) {
    console.log(`[LOCKDIN] Demo pact ${DEMO_INVITE_CODE} already exists; skipping insert.`);
    await pool.end();
    return;
  }

  const startDate = new Date(Date.now() - 8 * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const preset = getPresetById("standard_pact");
  const rulesJson = stampServerPactRules(preset.defaults.rules);

  const canonicalContract = JSON.stringify({
    title: "Iron Pact 2027",
    stakeMode: "ez_mode",
    payoutRule: "low_miss_split",
    durationWeeks: preset.defaults.durationWeeks,
    workoutsPerWeek: preset.defaults.workoutsPerWeek,
    penaltyCents: preset.defaults.penaltyCents,
    currency: "EUR",
    startDate,
    rulesJson,
  });
  const rulesHash = sha256Hex(canonicalContract);

  const [pact] = await db
    .insert(pacts)
    .values({
      creatorId: alex.id,
      title: "Iron Pact 2027",
      presetId: "standard_pact",
      stakeMode: "ez_mode",
      payoutRule: "low_miss_split",
      status: "active",
      durationWeeks: preset.defaults.durationWeeks,
      workoutsPerWeek: preset.defaults.workoutsPerWeek,
      penaltyCents: preset.defaults.penaltyCents,
      currency: "EUR",
      startDate,
      rulesJson,
      rulesHash,
      inviteCode: DEMO_INVITE_CODE,
      teamLeaderboardOptIn: false,
      startedAt: now,
    })
    .returning();

  const sickAllowance = computeSickCreditsAllowance(
    preset.defaults.workoutsPerWeek,
    rulesJson.sickDaysPerYear,
    preset.defaults.durationWeeks
  );

  await db.insert(pactMembers).values([
    {
      pactId: pact.id,
      userId: alex.id,
      role: "creator",
      status: "active",
      targetWorkoutsPerWeek: 3,
      signedRulesHash: rulesHash,
      signedAt: now,
      sickCreditsAllowance: sickAllowance,
      teamLeaderboardConsent: false,
      joinedAt: now,
    },
    {
      pactId: pact.id,
      userId: marco.id,
      role: "member",
      status: "active",
      targetWorkoutsPerWeek: 3,
      signedRulesHash: rulesHash,
      signedAt: now,
      sickCreditsAllowance: sickAllowance,
      teamLeaderboardConsent: false,
      joinedAt: now,
    },
  ]);

  const alexDoneByWeek: Record<number, number> = { 4: 2 };
  const marcoDoneByWeek: Record<number, number> = { 2: 2, 5: 1, 7: 2 };

  for (let weekIndex = 0; weekIndex < 8; weekIndex++) {
    const weekStartIso = getWeekStartDateIso(startDate, weekIndex);
    const weekStartMs = new Date(`${weekStartIso}T18:00:00.000Z`).getTime();
    const finalizedAt = new Date(weekStartMs + 7 * 24 * 60 * 60 * 1000);

    const alexDone = alexDoneByWeek[weekIndex] ?? 3;
    const marcoDone = marcoDoneByWeek[weekIndex] ?? 3;

    for (let d = 0; d < alexDone; d++) {
      const performedAt = new Date(weekStartMs + d * 2 * 24 * 60 * 60 * 1000);
      await db.insert(workouts).values({
        pactId: pact.id,
        userId: alex.id,
        weekIndex,
        localDate: performedAt.toISOString().slice(0, 10),
        performedAt,
        source: "hevy",
        workoutCategory: "gym",
        creditUnits: 2,
        externalId: `seed_alex_w${weekIndex}_d${d}`,
        title: d === 0 ? "Push Hypertrophy" : d === 1 ? "Pull & Back" : "Legs Strength",
        durationMinutes: 55 + d * 5,
        metricsJson: {
          durationMinutes: 55 + d * 5,
          totalVolumeKg: 6200 + weekIndex * 240 + d * 350,
          topLiftKg: 80 + weekIndex * 2,
          topLiftName: "Bench Press",
          setCount: 16,
        },
        status: "verified",
      });
    }

    for (let d = 0; d < marcoDone; d++) {
      const performedAt = new Date(weekStartMs + d * 2 * 24 * 60 * 60 * 1000);
      await db.insert(workouts).values({
        pactId: pact.id,
        userId: marco.id,
        weekIndex,
        localDate: performedAt.toISOString().slice(0, 10),
        performedAt,
        source: "strava",
        workoutCategory: "cardio",
        creditUnits: 2,
        externalId: `seed_marco_w${weekIndex}_d${d}`,
        title: d === 0 ? "Evening Strength" : "Tempo Run",
        durationMinutes: 48,
        metricsJson: {
          durationMinutes: 48,
          distanceMeters: d === 0 ? 0 : 8200,
          setCount: d === 0 ? 14 : undefined,
        },
        status: "verified",
      });
    }

    const alexMiss = Math.max(0, 3 - alexDone);
    const marcoMiss = Math.max(0, 3 - marcoDone);

    await db.insert(weeklyEvaluations).values([
      {
        pactId: pact.id,
        userId: alex.id,
        weekIndex,
        targetWorkouts: 3,
        completedWorkouts: alexDone,
        completedUnits: alexDone * 2,
        missedWorkouts: alexMiss,
        missedUnits: alexMiss * 2,
        penaltyCents: alexMiss * pact.penaltyCents,
        freezeApplied: false,
        flexApplied: false,
        finalizedAt,
      },
      {
        pactId: pact.id,
        userId: marco.id,
        weekIndex,
        targetWorkouts: 3,
        completedWorkouts: marcoDone,
        completedUnits: marcoDone * 2,
        missedWorkouts: marcoMiss,
        missedUnits: marcoMiss * 2,
        penaltyCents: marcoMiss * pact.penaltyCents,
        freezeApplied: false,
        flexApplied: false,
        finalizedAt,
      },
    ]);

    if (alexMiss > 0) {
      await db.insert(ledgerEntries).values({
        pactId: pact.id,
        userId: alex.id,
        type: "weekly_penalty",
        amountCents: alexMiss * pact.penaltyCents,
        principalAmountCents: alexMiss * pact.penaltyCents,
        feeAmountCents: 0,
        currency: "EUR",
        status: "pending",
        externalRef: `seed_penalty_${alex.id}_w${weekIndex}`,
        metaJson: { weekIndex, missedWorkouts: alexMiss, missedUnits: alexMiss * 2 },
      });
    }

    if (marcoMiss > 0) {
      await db.insert(ledgerEntries).values({
        pactId: pact.id,
        userId: marco.id,
        type: "weekly_penalty",
        amountCents: marcoMiss * pact.penaltyCents,
        principalAmountCents: marcoMiss * pact.penaltyCents,
        feeAmountCents: 0,
        currency: "EUR",
        status: "pending",
        externalRef: `seed_penalty_${marco.id}_w${weekIndex}`,
        metaJson: { weekIndex, missedWorkouts: marcoMiss, missedUnits: marcoMiss * 2 },
      });
    }
  }

  await db.insert(activityEvents).values([
    {
      pactId: pact.id,
      userId: alex.id,
      eventType: "pact_started",
      payloadJson: { message: 'Contract locked! "Iron Pact 2027" is active (demo seed).' },
    },
    {
      pactId: pact.id,
      userId: marco.id,
      eventType: "workout_synced",
      payloadJson: { message: "Marco synced a session via Strava (48 min).", source: "strava" },
    },
    {
      pactId: pact.id,
      userId: alex.id,
      eventType: "workout_synced",
      payloadJson: { message: "Alex synced Push Hypertrophy via Hevy.", source: "hevy" },
    },
  ]);

  console.log(`[LOCKDIN] Seed complete. Pact ID: ${pact.id}, Invite Code: ${DEMO_INVITE_CODE}`);
  await pool.end();
}

seed().catch((err: unknown) => {
  console.error("[LOCKDIN] Seed failed:", err);
  process.exit(1);
});
