import React from "react";
import type { Metadata } from "next";
import { formatLegalValue, getConfig } from "@/lib/config";
import { getServerI18n } from "@/lib/i18n/server";
import { LegalPageFrame } from "@/components/LegalPageFrame";
import { CancelContractClient } from "@/components/CancelContractClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Verträge hier kündigen · Cancel Contracts",
  description: "Two-step statutory contract cancellation flow pursuant to § 312k BGB.",
};

export default async function CancelPage(props: {
  searchParams?: Promise<{ id?: string | string[]; token?: string | string[] }>;
}) {
  const { locale, t } = await getServerI18n();
  const config = getConfig();
  const operatorName = formatLegalValue(config.legal.companyName);
  const resolvedParams = (await props.searchParams) ?? {};
  const confirmId =
    typeof resolvedParams.id === "string" && resolvedParams.id.trim().length > 0
      ? resolvedParams.id.trim()
      : undefined;
  const confirmToken =
    typeof resolvedParams.token === "string" && resolvedParams.token.trim().length > 0
      ? resolvedParams.token.trim()
      : undefined;

  return (
    <LegalPageFrame
      locale={locale}
      badge={t.cancel.badge}
      title={t.cancel.title}
      subtitle={t.cancel.subtitle}
    >
      <CancelContractClient
        operatorName={operatorName}
        confirmId={confirmId}
        confirmToken={confirmToken}
      />
    </LegalPageFrame>
  );
}
