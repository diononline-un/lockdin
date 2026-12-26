import React from "react";
import { isHostedMode, isPublicShamePhotosEnabled } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { loadWallOfShame } from "@/lib/public-rankings";
import { AppShell } from "@/components/AppShell";
import { WallOfShameClient } from "@/components/WallOfShameClient";

export const dynamic = "force-dynamic";

export default async function WallOfShamePage() {
  let sessionUser = null;
  let entries: Awaited<ReturnType<typeof loadWallOfShame>> = [];

  try {
    sessionUser = await getSessionUser();
  } catch {
    sessionUser = null;
  }

  try {
    const raw = await loadWallOfShame(50);
    entries = raw.map((e) => ({
      ...e,
      publicPhotoUrl: e.publicPhotoUrl
        ? e.publicPhotoUrl.replace("/api/public/shame-photo/", "/api/public/shame-media/")
        : null,
    }));
  } catch {
    entries = [];
  }

  return (
    <AppShell
      appMode={isHostedMode() ? "hosted" : "selfhosted"}
      user={
        sessionUser
          ? {
              displayName: sessionUser.displayName,
              avatarInitials: sessionUser.avatarInitials,
              email: sessionUser.email,
            }
          : null
      }
    >
      <WallOfShameClient
        entries={entries}
        publicPhotosEnabled={isPublicShamePhotosEnabled()}
      />
    </AppShell>
  );
}
