import { after } from "next/server";
import { denied, isAllowed, viewerJson } from "@/lib/auth";
import { expireStuckRuns, pool } from "@/lib/db";
import { BadFile, createRun, processRun } from "@/lib/pipeline/run";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET() {
  await expireStuckRuns();
  const [runs, inbound] = await Promise.all([
    pool().query(
      `select r.id, r.source, r.filename, r.sender, r.status, r.outcome, r.final_status, r.fraud, r.explanation, r.po_number,
              r.created_at, r.started_at, r.finished_at, r.reply->>'status' as reply_status, r.reply->>'kind' as reply_kind,
              coalesce(r.records->'vendor'->>'name', v.name, r.extracted->>'vendorName') as vendor, r.extracted->>'invoiceNumber' as invoice_number,
              (r.extracted->>'total')::numeric as total
       from runs r left join vendors v on v.id = r.vendor_id order by r.created_at desc limit 200`,
    ),
    pool().query("select sender, subject, note, created_at from inbound_log order by created_at desc limit 10"),
  ]);
  return viewerJson({ runs: runs.rows, inbound: inbound.rows });
}

export async function POST(request: Request) {
  if (!(await isAllowed())) return denied();
  const file = (await request.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Choose a PDF to upload" }, { status: 400 });
  try {
    const id = await createRun({ bytes: Buffer.from(await file.arrayBuffer()), filename: file.name, source: "upload" });
    after(() => processRun(id!));
    return Response.json({ id }, { status: 201 });
  } catch (err) {
    if (err instanceof BadFile) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
