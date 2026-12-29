import { denied, isAllowed, viewerJson } from "@/lib/auth";
import { getChanges, getPos, getVendors, pool } from "@/lib/db";
import { editRecord, RecordError, type Edit } from "@/lib/records";
import { RULES } from "@/lib/rules/config";

export const dynamic = "force-dynamic";

/** Everything decisions are checked against. Small enough in this demo to send in one go. */
export async function GET() {
  const [vendors, orders, changes, invoices] = await Promise.all([
    getVendors(),
    getPos(),
    getChanges(),
    pool().query(
      `select id, vendor_id as "vendorId", po_number as "poNumber", extracted->>'invoiceNumber' as number, taxable,
              status, final_status, fraud, created_at as at from runs where vendor_id is not null order by created_at desc limit 500`,
    ),
  ]);
  return viewerJson({ vendors, orders, changes, invoices: invoices.rows, rules: RULES });
}

export async function POST(request: Request) {
  if (!(await isAllowed())) return denied();
  const edit = (await request.json().catch(() => null)) as Edit | null;
  if (!edit || !["vendor", "order", "receipt"].includes(edit.kind) || !["save", "delete"].includes(edit.action))
    return Response.json({ error: "Unknown change" }, { status: 400 });
  try {
    return Response.json({ ok: true, ...(await editRecord(edit)) });
  } catch (err) {
    if (err instanceof RecordError) return Response.json({ error: err.message, ...err.extra }, { status: err.status });
    throw err;
  }
}
