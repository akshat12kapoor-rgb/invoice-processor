import { after } from "next/server";
import { denied, isAllowed, viewerJson } from "@/lib/auth";
import { expireStuckRuns, getPos, getRun, getVendors, pool } from "@/lib/db";
import { processRun, retryRun, ReviewError, reviewRun } from "@/lib/pipeline/run";
import { ReplyError, sendReply } from "@/lib/reply";

export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  await expireStuckRuns();
  const run = await getRun(id);
  if (!run) return Response.json({ error: "Invoice not found" }, { status: 404 });
  const [events, vendors, pos, original] = await Promise.all([
    pool().query("select stage, status, summary, data, started_at, finished_at from run_events where run_id = $1", [id]),
    getVendors(),
    getPos(),
    run.duplicate_of ? getRun(run.duplicate_of) : null,
  ]);
  return viewerJson({
    run,
    events: events.rows,
    // For the person deciding now. What the decision used is in run.records, which never changes.
    pos: pos.filter((p) => p.vendorId === run.vendor_id && p.vendorId !== null),
    versions: Object.fromEntries([...vendors.map((v) => [`vendor:${v.id}`, v.version]), ...pos.map((p) => [`order:${p.number}`, p.version])]),
    original: original && { id: original.id, invoiceNumber: original.extracted?.invoiceNumber ?? null },
  });
}

export async function POST(request: Request, { params }: Context) {
  if (!(await isAllowed())) return denied();
  const { id } = await params;
  if (!(await getRun(id))) return Response.json({ error: "Invoice not found" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  try {
    if (body.action === "review" && (body.decision === "approve" || body.decision === "reject")) {
      await reviewRun(id, body.decision, String(body.note ?? ""), body.poNumber ? String(body.poNumber) : undefined);
    } else if (body.action === "retry") {
      if (!(await retryRun(id))) return Response.json({ error: "Only failed runs can be retried" }, { status: 409 });
      after(() => processRun(id));
    } else if (body.action === "send") {
      const reply = await sendReply(id);
      if (reply.status === "failed") return Response.json({ error: reply.error }, { status: 502 });
    } else {
      return Response.json({ error: "Unknown action" }, { status: 400 });
    }
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof ReviewError || err instanceof ReplyError) return Response.json({ error: err.message }, { status: 409 });
    throw err;
  }
}
