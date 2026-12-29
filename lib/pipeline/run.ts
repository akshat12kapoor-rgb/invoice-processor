import { createHash, randomUUID } from "node:crypto";
import { getPos, getPrior, getRun, getVendors, lockDecisions, pool, transaction, type Db, type EventRow } from "../db";
import { extract } from "../extract";
import { refreshDraft, sendReply } from "../reply";
import {
  checkAmount,
  checkCompleteness,
  checkDuplicate,
  checkReceipt,
  checkVendor,
  compareLines,
  decide,
  findVendor,
  hasArithmeticProblem,
  matchPo,
  taxableValue,
  toBilledLines,
} from "../rules";
import { RULES } from "../rules/config";
import { loadPdf, removePdf, savePdf } from "../storage";
import { STAGES, type Extracted, type Finding, type PriorInvoice, type PurchaseOrder, type Snapshot, type StageId, type Vendor } from "../types";

export const MAX_BYTES = 4 * 1024 * 1024; // Vercel refuses requests over 4.5 MB

export class BadFile extends Error {}

/** Both upload and email come through here. Returns null if this email attachment was already taken in. */
export async function createRun(input: {
  bytes: Buffer;
  filename: string;
  source: "upload" | "email";
  sender?: string;
  emailId?: string;
  attachmentId?: string;
}): Promise<string | null> {
  const { bytes } = input;
  if (bytes.length > MAX_BYTES) throw new BadFile("The file is larger than 4 MB");
  if (!bytes.subarray(0, 1024).includes("%PDF-")) throw new BadFile("The file is not a PDF");
  const id = randomUUID();
  const key = await savePdf(id, bytes);
  const { rowCount } = await pool().query(
    `insert into runs (id, source, filename, file_hash, storage_key, sender, email_id, attachment_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (email_id, attachment_id) do nothing`,
    [
      id,
      input.source,
      input.filename.slice(0, 200),
      createHash("sha256").update(bytes).digest("hex"),
      key,
      input.sender ?? null,
      input.emailId ?? null,
      input.attachmentId ?? null,
    ],
  );
  if (rowCount) return id;
  await removePdf(key);
  return null;
}

type StageResult = { status: EventRow["status"]; summary: string; data?: unknown };

async function record(runId: string, stage: StageId, r: StageResult, db: Db = pool()) {
  await db.query(
    `insert into run_events (run_id, stage, status, summary, data, finished_at)
     values ($1,$2,$3::text,$4,$5, case when $3::text = 'running' then null else clock_timestamp() end)
     on conflict (run_id, stage) do update
       set status = excluded.status, summary = excluded.summary, data = excluded.data, finished_at = coalesce(run_events.finished_at, excluded.finished_at)`,
    [runId, stage, r.status, r.summary, r.data === undefined ? null : JSON.stringify(r.data)],
  );
}

const fromFindings = (findings: Finding[], data: object = {}): StageResult => {
  const problems = findings.filter((f) => f.status === "review" || f.status === "reject");
  const shown = problems.length ? problems : findings.filter((f) => f.status === "pass");
  return {
    status: problems.some((f) => f.status === "reject") ? "fail" : problems.length ? "flag" : "pass",
    summary: shown.map((f) => f.title).join(". "),
    data: { findings, ...data },
  };
};

/** Every rule, in order. Run once to show progress and again, under the lock, for the decision. */
function evaluate(e: Extracted, hash: string, sender: string | null, vendors: Vendor[], pos: PurchaseOrder[], prior: PriorInvoice[]) {
  const vendor = findVendor(e, vendors);
  const taxable = taxableValue(e);
  const match = matchPo(e, taxable, vendor?.id ?? null, pos);
  const duplicate = checkDuplicate(e, vendor?.id ?? null, hash, prior);
  const now = new Date();
  const lines = compareLines(e, taxable, match.po);
  const validate = checkCompleteness(e);
  const vendorFindings = checkVendor(e, vendor, sender, { vendors, now });
  const amount = checkAmount(e, taxable, match.po, lines);
  const receipt = checkReceipt(lines, match.po);
  const needsPo: StageResult = { status: "skipped", summary: "Needs a purchase order to compare with" };
  const snapshot: Snapshot = { at: now.toISOString(), vendor, po: match.po, lines, rules: RULES };
  const stages: [StageId, StageResult][] = [
    ["validate", fromFindings(validate)],
    ["vendor", fromFindings(vendorFindings)],
    ["duplicate", fromFindings(duplicate.findings, { duplicateOf: duplicate.duplicateOf })],
    ["po", fromFindings(match.findings, { candidates: match.candidates })],
    ["amount", match.po ? fromFindings(amount) : needsPo],
    ["receipt", match.po ? fromFindings(receipt) : needsPo],
  ];
  return { vendor, taxable, match, duplicate, snapshot, stages, findings: [...validate, ...vendorFindings, ...duplicate.findings, ...match.findings, ...amount, ...receipt] };
}

export async function processRun(runId: string): Promise<void> {
  // Claiming the run makes repeated calls harmless.
  const claimed = await pool().query(
    "update runs set status = 'running', started_at = now() where id = $1 and status = 'queued' returning *",
    [runId],
  );
  const run = claimed.rows[0];
  if (!run) return;

  let current: StageId = "intake";
  const stage = async (id: StageId, work: () => Promise<StageResult> | StageResult) => {
    current = id;
    await record(runId, id, { status: "running", summary: "" });
    await record(runId, id, await work());
  };

  try {
    let pdf!: Buffer;
    await stage("intake", async () => {
      pdf = await loadPdf(run.storage_key);
      const via = run.source === "email" ? `Received by email from ${run.sender}` : "Uploaded";
      return {
        status: "pass",
        summary: `${via}, ${Math.max(1, Math.round(pdf.length / 1024))} KB`,
        data: { fingerprint: run.file_hash.slice(0, 16) },
      };
    });

    let e!: Extracted;
    await stage("extract", async () => {
      e = await extract(pdf);
      let reread = false;
      if (hasArithmeticProblem(checkCompleteness(e))) {
        // Was that a misread or a real mistake? Read the page again in more detail. The AI is not told
        // why, so it cannot be tempted to make the numbers fit. If the second read fails, keep the first.
        reread = true;
        const second = await extract(pdf, { careful: true }).catch(() => null);
        if (second && !hasArithmeticProblem(checkCompleteness(second))) e = second;
      }
      const found = Object.entries(e).filter(([k, v]) => k !== "lines" && v !== null).length;
      const items = `${e.lines.length} line item${e.lines.length === 1 ? "" : "s"}`;
      return {
        status: "pass",
        summary: `${found} fields and ${items} found${reread ? ". Read twice because the numbers did not add up" : ""}`,
        data: { reread },
      };
    });
    await pool().query("update runs set extracted = $2 where id = $1", [runId, JSON.stringify(e)]);

    const [vendors, pos, prior] = await Promise.all([getVendors(), getPos(), getPrior(runId)]);
    const v = evaluate(e, run.file_hash, run.sender, vendors, pos, prior);
    for (const [id, result] of v.stages) await stage(id, () => result);

    await stage("decide", () =>
      transaction(async (c): Promise<StageResult> => {
        await lockDecisions(c);
        // Another invoice may have been approved, or a record edited, since the checks above. So check
        // again under the lock, and show and save this result: it is the one the decision is based on.
        const f = evaluate(e, run.file_hash, run.sender, await getVendors(c), await getPos(c), await getPrior(runId, c));
        for (const [id, result] of f.stages) await record(runId, id, result, c);
        const { findings } = f;
        const d = decide(findings);
        const final = { approve: "approved", review: "review", reject: "rejected" }[d.outcome];
        await c.query(
          `update runs set status = 'done', outcome = $2, final_status = $3, fraud = $4, findings = $5, candidates = $6, explanation = $7,
             vendor_id = $8, po_number = $9, duplicate_of = $10, taxable = $11, records = $12, billed_lines = $13, error = null, finished_at = clock_timestamp() where id = $1`,
          [
            runId,
            d.outcome,
            final,
            d.fraud,
            JSON.stringify(findings),
            JSON.stringify(f.match.candidates),
            d.explanation,
            f.vendor?.id ?? null,
            f.match.po?.number ?? null,
            f.duplicate.duplicateOf,
            f.taxable,
            JSON.stringify(f.snapshot),
            JSON.stringify(toBilledLines(f.snapshot.lines)),
          ],
        );
        return {
          status: d.outcome === "approve" ? "pass" : d.outcome === "review" ? "flag" : "fail",
          summary: { approve: "Approved", review: "Needs review", reject: "Rejected" }[d.outcome],
        };
      }),
    );
  } catch (err) {
    console.error(`Run ${runId} failed at ${current}`, err);
    await fail(runId, current, err);
    return;
  }

  // The decision is saved; a problem with the reply must not undo it.
  try {
    const reply = await refreshDraft(runId);
    if (reply?.kind === "confirmation" && run.source === "email") await sendReply(runId);
  } catch (err) {
    console.error(`Reply for run ${runId} failed`, err);
  }
}

async function fail(runId: string, at: StageId, err: unknown) {
  const reason = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  await record(runId, at, {
    status: "fail",
    summary: at === "extract" ? "The invoice could not be read" : "This step failed",
    data: { error: reason },
  });
  for (const s of STAGES.slice(STAGES.findIndex((x) => x.id === at) + 1))
    await record(runId, s.id, { status: "skipped", summary: "" });
  // An invoice that cannot be processed goes to a person. It is never approved.
  await pool().query(
    `update runs set status = 'failed', outcome = 'review', final_status = 'review', error = $2, finished_at = now(),
       explanation = 'Held for a person to check. The automatic process could not finish, so nothing was approved.' where id = $1`,
    [runId, reason],
  );
}

export async function retryRun(runId: string): Promise<boolean> {
  return transaction(async (c) => {
    const { rowCount } = await c.query(
      `update runs set status = 'queued', outcome = null, final_status = null, explanation = null, error = null,
         started_at = null, finished_at = null, created_at = now()
       where id = $1 and status = 'failed' and coalesce(final_status, 'review') = 'review' and storage_key is not null`,
      [runId],
    );
    if (rowCount) await c.query("delete from run_events where run_id = $1", [runId]);
    return Boolean(rowCount);
  });
}

export class ReviewError extends Error {}

/** A person's decision. Approval uses the same lock and reduces the same PO balance as an automatic one. */
export async function reviewRun(runId: string, decision: "approve" | "reject", note: string, poNumber?: string) {
  await transaction(async (c) => {
    await lockDecisions(c);
    const run = await getRun(runId, c);
    if (!run || run.final_status !== "review") throw new ReviewError("This invoice is not waiting for review");
    if (!note.trim()) throw new ReviewError("Please add a short note explaining the decision");
    let po = run.po_number;
    let seen: Snapshot | null = null;
    let billed = run.billed_lines;
    if (decision === "approve") {
      if (!run.vendor_id || run.taxable === null)
        throw new ReviewError("The vendor and pre-tax amount must be known before this can be approved");
      const vendor = (await getVendors(c)).find((v) => v.id === run.vendor_id);
      if (vendor?.status !== "approved") throw new ReviewError("This vendor has not been approved yet");
      po = poNumber || po;
      const order = (await getPos(c)).find((p) => p.number === po);
      if (!order || order.vendorId !== run.vendor_id) throw new ReviewError("Choose one of this vendor's purchase orders first");
      // Save what the person was looking at, and count these quantities against the order they chose.
      const lines = compareLines(run.extracted!, run.taxable, order);
      seen = { at: new Date().toISOString(), vendor, po: order, lines, rules: RULES };
      billed = toBilledLines(lines);
    }
    await c.query("update runs set final_status = $2, review_note = $3, po_number = $4, billed_lines = $5, review = $6 where id = $1", [
      runId,
      decision === "approve" ? "approved" : "rejected",
      note.trim().slice(0, 1000),
      po,
      billed && JSON.stringify(billed),
      JSON.stringify({ decision, at: new Date().toISOString(), records: seen }),
    ]);
  });
  await refreshDraft(runId);
}
