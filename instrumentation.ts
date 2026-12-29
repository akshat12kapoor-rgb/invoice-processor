/** Runs once when a server starts, before it takes requests. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build" || !process.env.DATABASE_URL) return;
  const { migrate } = await import("./lib/db");
  // If the database is unreachable, start anyway: each screen then shows its own error and recovers later.
  await migrate().catch((err) => console.error("Could not update the database", err));
}
