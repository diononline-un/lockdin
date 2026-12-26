import React from "react";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { mirrorSnapshots, workouts } from "@/db/schema";
import { isHostedMode, isPublicShamePhotosEnabled } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { loadPactWarRoom } from "@/lib/pact-loader";
import { AppShell } from "@/components/AppShell";
import { WarRoomClient } from "@/components/WarRoomClient";

export const dynamic = "force-dynamic";

export default async function PactWarRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkin?: string }>;
}) {
  const user = await getSessionUser();
  const { id } = await params;
  const sp = await searchParams;

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/pacts/${id}`)}`);
  }

  const data = await loadPactWarRoom(id, user.id);
  if (!data) {
    notFound();
  }

  // `loadPactWarRoom` verifies viewer membership; resolve safe `/api/media/...` URLs
  // strictly for pact workouts and viewer's own private mirror snapshots.
  const [workoutMediaRows, ownMirrorRows] = await Promise.all([
    db
      .select({ id: workouts.id, photoStorageKey: workouts.photoStorageKey })
      .from(workouts)
      .where(eq(workouts.pactId, id)),
    db
      .select({ id: mirrorSnapshots.id, storageKey: mirrorSnapshots.storageKey })
      .from(mirrorSnapshots)
      .where(
        and(
          eq(mirrorSnapshots.pactId, id),
          eq(mirrorSnapshots.userId, user.id)
        )
      ),
  ]);

  const workoutMediaUrls: Record<string, string> = {};
  for (const row of workoutMediaRows) {
    if (row.photoStorageKey) {
      workoutMediaUrls[row.id] = `/api/media/${row.photoStorageKey}`;
    }
  }

  const mirrorMediaUrls: Record<string, string> = {};
  for (const row of ownMirrorRows) {
    if (row.storageKey) {
      mirrorMediaUrls[row.id] = `/api/media/${row.storageKey}`;
    }
  }

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={{
        displayName: user.displayName,
        avatarInitials: user.avatarInitials,
        email: user.email,
      }}
    >
      <WarRoomClient
        data={data}
        viewerUserId={user.id}
        workoutMediaUrls={workoutMediaUrls}
        mirrorMediaUrls={mirrorMediaUrls}
        cycleRecoveryOptIn={user.cycleRecoveryOptIn}
        publicShamePhotosEnabled={isPublicShamePhotosEnabled()}
        userPublicShamePhotosOptIn={
          user.publicShamePhotosOptIn &&
          user.art9ConsentAt !== null &&
          user.art9ConsentRevokedAt === null
        }
        openCheckInInitially={sp.checkin === "1"}
      />
    </AppShell>
  );
}
