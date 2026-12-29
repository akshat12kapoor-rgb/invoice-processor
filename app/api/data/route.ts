import { denied, isAllowed } from "@/lib/auth";
import { getPos, getVendors } from "@/lib/db";
import { RULES } from "@/lib/rules/config";
import { resetData } from "@/lib/seed";

export const dynamic = "force-dynamic";

export async function GET() {
  const [vendors, pos] = await Promise.all([getVendors(), getPos()]);
  return Response.json({ vendors: vendors.map((v) => ({ id: v.id, name: v.name, gstin: v.gstin, status: v.status })), pos, rules: RULES });
}

/** Clears every run and restores the starting data. */
export async function DELETE() {
  if (!(await isAllowed())) return denied();
  await resetData();
  return Response.json({ ok: true });
}
