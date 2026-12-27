import React from "react";
import { isHostedMode } from "@/lib/config";
import { AppShell } from "@/components/AppShell";
import { ForgotPasswordClient } from "@/components/ForgotPasswordClient";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;

  return (
    <AppShell appMode={isHostedMode() ? "hosted" : "selfhosted"} hideHeaderNav>
      <ForgotPasswordClient nextParam={sp.next} />
    </AppShell>
  );
}
