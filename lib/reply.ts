import { Resend } from "resend";
import { getRun, getVendors, pool, type Reply, type RunRow } from "./db";
import { inr } from "./rules";
import type { Vendor } from "./types";

const COMPANY = "Meridian Foods, Accounts Payable";

/** Replies are fixed templates filled from rule results, so they can never promise something the rules did not decide. */
export function draftReply(
  run: Pick<RunRow, "extracted" | "findings" | "fraud" | "final_status" | "po_number" | "review_note">,
  vendor: Vendor | null,
): Reply | null {
  // Never tip off a suspicious sender, and never write to a vendor we have not approved.
  if (!vendor || vendor.status !== "approved") return null;
  if (run.fraud && run.final_status !== "approved") return null;

  const e = run.extracted;
  const ref = e?.invoiceNumber ? `invoice ${e.invoiceNumber}` : "your invoice";
  const wrap = (kind: Reply["kind"], subject: string, body: string): Reply => ({
    kind,
    to: vendor.email,
    subject,
    body: `Hello ${vendor.name},\n\n${body}\n\nRegards,\n${COMPANY}`,
    status: "draft",
  });

  if (run.final_status === "approved")
    return wrap(
      "confirmation",
      `Approved: ${ref}`,
      `Thank you. We have received and approved ${ref}${e?.total ? ` for ${inr(e.total)}` : ""}${run.po_number ? ` against ${run.po_number}` : ""}. It will be paid on our normal terms.`,
    );
  if (run.final_status === "rejected") {
    const why = run.findings?.filter((f) => f.status === "reject").map((f) => f.detail).join(" ");
    return wrap(
      "rejection",
      `Not accepted: ${ref}`,
      `We could not accept ${ref}. ${why || run.review_note || ""}\n\nIf you think this is a mistake, please reply to this email.`,
    );
  }
  const questions = run.findings?.flatMap((f) => (f.vendorQuery ? [f.vendorQuery] : [])) ?? [];
  if (!questions.length) return null;
  return wrap("query", `Question about ${ref}`, `We need your help before we can process ${ref}:\n\n${questions.map((q) => `- ${q}`).join("\n")}`);
}

export async function refreshDraft(runId: string): Promise<Reply | null> {
  const run = await getRun(runId);
  if (!run) return null;
  const vendor = (await getVendors()).find((v) => v.id === run.vendor_id) ?? null;
  const reply = draftReply(run, vendor);
  await pool().query("update runs set reply = $2 where id = $1", [runId, reply && JSON.stringify(reply)]);
  return reply;
}

/** The reply could not be sent as it stands, for a reason the person can act on. */
export class ReplyError extends Error {}

export async function sendReply(runId: string): Promise<Reply> {
  // The vendor's address may have been edited after this was drafted. Never send to the old one, and
  // never switch silently: redraft it and let the person look again.
  const run = await getRun(runId);
  if (run?.reply && ["draft", "failed"].includes(run.reply.status)) {
    const vendor = (await getVendors()).find((v) => v.id === run.vendor_id);
    if (vendor?.email !== run.reply.to || vendor.status !== "approved") {
      const fresh = await refreshDraft(runId);
      throw new ReplyError(
        fresh
          ? `The email on file for ${vendor!.name} changed after this was drafted. It is now addressed to ${fresh.to}. Check it, then send again.`
          : "This vendor is no longer approved, so the reply was withdrawn.",
      );
    }
  }
  // Claim the draft first, so a double click cannot send it twice.
  const claimed = await pool().query(
    `update runs set reply = jsonb_set(reply, '{status}', '"sending"') where id = $1 and reply->>'status' in ('draft','failed') returning reply`,
    [runId],
  );
  if (!claimed.rowCount) throw new ReplyError("There is no unsent reply for this invoice");
  const reply: Reply = claimed.rows[0].reply;
  // Without a verified domain Resend only delivers to the account owner, so the demo can redirect there.
  const deliveredTo = process.env.DEMO_REPLY_TO || reply.to;
  let error: string | undefined;
  if (!process.env.RESEND_API_KEY) error = "Email is not set up yet (RESEND_API_KEY is missing).";
  else {
    try {
      const sent = await new Resend(process.env.RESEND_API_KEY).emails.send({
        from: process.env.REPLY_FROM || "Meridian Foods AP <onboarding@resend.dev>",
        to: deliveredTo,
        subject: reply.subject,
        text: reply.body,
      });
      error = sent.error?.message;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  const result: Reply = error
    ? { ...reply, status: "failed", error }
    : { ...reply, status: "sent", error: undefined, deliveredTo, sentAt: new Date().toISOString() };
  await pool().query("update runs set reply = $2 where id = $1", [runId, JSON.stringify(result)]);
  return result;
}
