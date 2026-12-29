import { denied, isAllowed } from "@/lib/auth";
import { resetData } from "@/lib/seed";

/** Clears every run and edit, and restores the original demo records. */
export async function DELETE() {
  if (!(await isAllowed())) return denied();
  await resetData();
  return Response.json({ ok: true });
}
