import React from "react";
import { redirect } from "next/navigation";
import { isHostedMode } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { LoginClient } from "@/components/LoginClient";
import { getSafeNextPath } from "@/components/safe-redirect";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;
  const safeNext = getSafeNextPath(sp.next, "/dashboard");

  try {
    const user = await getSessionUser();
    if (user) {
      redirect(safeNext);
    }
  } catch {
    // Allow login page render even if session lookup throws
  }

  return (
    <AppShell appMode={isHostedMode() ? "hosted" : "selfhosted"} hideHeaderNav>
      <LoginClient nextParam={sp.next} />
    </AppShell>
  );
}
