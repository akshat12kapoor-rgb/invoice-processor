import { denied, isAllowed } from "@/lib/auth";
import { markEmail } from "@/lib/emails";

/** Marks a skipped email as dealt with, or undoes that. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAllowed())) return denied();
  const body = await request.json().catch(() => null);
  if (typeof body?.handled !== "boolean") return Response.json({ error: "Unknown action" }, { status: 400 });
  if (!(await markEmail((await params).id, body.handled))) return Response.json({ error: "This email is not here any more. The demo may have been reset." }, { status: 404 });
  return Response.json({ ok: true });
}
