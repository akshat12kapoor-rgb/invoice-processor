import type { SkippedEmail } from "@/lib/emails";

/** One invoice, as `/api/runs` returns it. */
export type Row = {
  id: string;
  source: "upload" | "email" | "seed";
  filename: string;
  sender: string | null;
  status: string;
  outcome: string | null;
  final_status: string | null;
  fraud: boolean;
  explanation: string | null;
  po_number: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  reply_status: string | null;
  vendor: string | null;
  invoice_number: string | null;
  total: number | null;
};
export type Data = { runs: Row[]; inbound: SkippedEmail[] };

export const LIMIT = 200; // the most invoices the server sends
export const DAYS = 30;

export const active = (r: Row) => r.status === "queued" || r.status === "running";
export const waiting = (r: Row) => !active(r) && r.final_status !== "approved" && r.final_status !== "rejected";

/** The dashboard's counts. Everything but the queue covers the last 30 days. */
export function figures(rows: Row[], now = Date.now()) {
  const since = now - DAYS * 24 * 60 * 60 * 1000;
  const at = (r: Row) => Date.parse(r.finished_at ?? r.created_at);
  const recent = rows.filter((r) => r.status === "done" && at(r) >= since);
  const approved = recent.filter((r) => r.final_status === "approved");
  const queue = rows.filter(waiting);
  return {
    queue: queue.length,
    onHold: queue.reduce((sum, r) => sum + (r.total ?? 0), 0),
    oldest: queue.length ? queue.reduce((a, b) => (a.created_at < b.created_at ? a : b)).created_at : null,
    approved: approved.length,
    // What was approved before the demo is loaded as history, with no record of who approved it.
    automatic: approved.filter((r) => r.outcome === "approve" && r.source !== "seed").length,
    rejected: recent.filter((r) => r.final_status === "rejected").length,
    processed: recent.length,
    /** The server's list stops inside the 30 days, so there may be more than we can count. */
    atLeast: rows.length >= LIMIT && rows.every((r) => Date.parse(r.created_at) >= since),
  };
}

/** Why an invoice is held, split into a heading and the detail behind it. */
export function whyHeld(r: Row): [title: string, detail: string] {
  if (r.status === "failed") return ["Processing stopped", "Open it to try again."];
  const text = (r.explanation ?? "").replace(/^Held for a person to check(, with a fraud warning)?\. /, "");
  const [title, ...detail] = text.split(": ");
  return [title.replace(/\.$/, ""), detail.join(": ")];
}

/** What to do about an email that was not taken in. */
export function emailStep(note: string): { step: string; vendors?: boolean } {
  if (note.startsWith("Unknown sender"))
    return { step: "If this is a real vendor, check by phone on a number you already have, update their email on file, then ask them to send it again.", vendors: true };
  if (note.startsWith("No PDF")) return { step: "Ask them to send the invoice as a PDF." };
  return { step: "Ask for the missing files in a new email." };
}
