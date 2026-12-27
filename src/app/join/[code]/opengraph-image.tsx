import { ImageResponse } from "next/og";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { pacts } from "@/db/schema";
import { formatMoney } from "@/lib/format";
import { normalizeInviteCode } from "@/lib/presets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const alt = "LOCKDIN Pact Invitation";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const cleanCode = normalizeInviteCode(code);

  let title = "Join Accountability Pact";
  let targetLine = "3x / week";
  let penaltyLine = "€20 / miss";
  let durationLine = "52 weeks";
  let hashPrefix = cleanCode;
  let stakeLabel = "EZ-MODE · FREE";

  try {
    const found = await db
      .select()
      .from(pacts)
      .where(eq(pacts.inviteCode, cleanCode))
      .limit(1);

    if (found.length > 0) {
      const p = found[0];
      title = p.title;
      targetLine = p.rulesJson.allowIndividualTargets
        ? `${p.rulesJson.minWorkoutsPerWeek}–${p.rulesJson.maxWorkoutsPerWeek}x / wk`
        : `${p.workoutsPerWeek}x / wk`;
      penaltyLine = `${formatMoney(p.penaltyCents, p.currency, "en")} / miss`;
      durationLine = `${p.durationWeeks} weeks`;
      hashPrefix = p.rulesHash.slice(0, 12);
      stakeLabel = p.stakeMode === "locked_in_mode" ? "LOCKED-IN-MODE" : "EZ-MODE · FREE";
    }
  } catch {
    // Render clean dark-mode fallback invite card if DB unavailable
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          backgroundColor: "#090A0C",
          color: "#F4F6F8",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px",
          borderTop: "8px solid #C8FF00",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ width: "42px", height: "9px", borderRadius: "2px", backgroundColor: "#C8FF00" }} />
              <div style={{ width: "42px", height: "9px", borderRadius: "2px", backgroundColor: "#C8FF00" }} />
              <div style={{ width: "26px", height: "9px", borderRadius: "2px", backgroundColor: "#C8FF00" }} />
            </div>
            <div style={{ fontSize: "40px", fontWeight: 800, letterSpacing: "-1px" }}>
              LOCKDIN
            </div>
          </div>

          <div
            style={{
              display: "flex",
              padding: "10px 20px",
              borderRadius: "8px",
              backgroundColor: "#181B21",
              border: "1px solid rgba(255,255,255,0.14)",
              color: stakeLabel.includes("LOCKED") ? "#FF5A1F" : "#C8FF00",
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "1px",
            }}
          >
            {stakeLabel}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ display: "flex", fontSize: "22px", color: "#C8FF00", fontWeight: 700, letterSpacing: "2px" }}>
            {`INVITE · ${cleanCode}`}
          </div>
          <div style={{ fontSize: "68px", fontWeight: 800, lineHeight: 1.05, color: "#F4F6F8" }}>
            {title.length > 34 ? `${title.slice(0, 34)}…` : title}
          </div>
          <div style={{ fontSize: "28px", color: "#98A2B3" }}>
            Show up. Or pay the pot.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            backgroundColor: "#111317",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "16px",
            padding: "28px 36px",
          }}
        >
          <div style={{ display: "flex", gap: "48px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ fontSize: "16px", color: "#98A2B3", textTransform: "uppercase" }}>
                Weekly Target
              </div>
              <div style={{ fontSize: "34px", fontWeight: 800, color: "#C8FF00" }}>
                {targetLine}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ fontSize: "16px", color: "#98A2B3", textTransform: "uppercase" }}>
                Penalty
              </div>
              <div style={{ fontSize: "34px", fontWeight: 800, color: "#FF5A1F" }}>
                {penaltyLine}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ fontSize: "16px", color: "#98A2B3", textTransform: "uppercase" }}>
                Duration
              </div>
              <div style={{ fontSize: "34px", fontWeight: 800, color: "#F4F6F8" }}>
                {durationLine}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px" }}>
            <div style={{ fontSize: "14px", color: "#98A2B3" }}>SHA-256 RULES HASH</div>
            <div style={{ display: "flex", fontSize: "24px", fontWeight: 700, color: "#F4F6F8" }}>
              {`${hashPrefix}…`}
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
