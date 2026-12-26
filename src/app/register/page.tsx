import React from "react";
import { redirect } from "next/navigation";
import { isHostedMode } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { RegisterClient } from "@/components/RegisterClient";
import { getSafeNextPath } from "@/components/safe-redirect";

export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; ref?: string }>;
}) {
  const sp = await searchParams;
  const safeNext = getSafeNextPath(sp.next, "/dashboard");

  try {
    const user = await getSessionUser();
    if (user) {
      redirect(safeNext);
    }
  } catch {
    // Allow register render even if session lookup fails
  }

  return (
    <AppShell appMode={isHostedMode() ? "hosted" : "selfhosted"} hideHeaderNav>
      <RegisterClient nextParam={sp.next} refParam={sp.ref} />
    </AppShell>
  );
}
