/**
 * Next.js runtime startup hook (RT-K05).
 * Enforces strict production fail-fast configuration validation when the Node.js server boots.
 * Skips static analysis during `next build` (`NEXT_PHASE === "phase-production-build"`).
 */
export async function register(): Promise<void> {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    const { assertProductionConfig } = await import("./lib/config");
    assertProductionConfig();
  }
}
