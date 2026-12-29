import type { Finding } from "../types";

/** What the person holding this invoice should do, most important first. Fixed text, never written by AI. */
const STEPS: [string, (vendor: string) => string][] = [
  ["duplicate_file", () => "Nothing to pay. Compare it with the earlier invoice if you are unsure."],
  ["duplicate_number", () => "Nothing to pay. Compare it with the earlier invoice if you are unsure."],
  ["gstin_mismatch", (v) => `Call ${v} on a number you already have, not one from the invoice, and ask for their GSTIN. Do not reply to the email.`],
  ["sender_mismatch", (v) => `Call ${v} on a number you already have, not one from the email. If they confirm the new address, update it on their record.`],
  ["vendor_unknown", () => "Check whether we buy from this company. If we do, add it under Records first."],
  ["vendor_unapproved", (v) => `Finish approving ${v} under Records before paying this.`],
  ["arithmetic", (v) => `Send the drafted question to ${v} and wait for a corrected invoice.`],
  ["tax_unclear", (v) => `Send the drafted question to ${v} and wait for a tax invoice.`],
  ["missing_fields", (v) => `Send the drafted question to ${v} and wait for a complete invoice.`],
  ["currency", (v) => `Send the drafted question to ${v} to confirm the amount in rupees.`],
  ["gstin_missing", (v) => `Send the drafted question to ${v} and wait for a copy with their GSTIN.`],
  ["duplicate_possible", () => "Open the earlier invoice and decide whether this is a second bill for the same thing."],
  ["po_ambiguous", () => "Ask the buyer which order this is for, then choose it below."],
  ["po_none", () => "Ask the buyer which order this is for. If there is none, it needs one before it can be paid."],
  ["po_not_found", (v) => `Send the drafted question to ${v}, or choose the right order below if you know it.`],
  ["po_wrong_vendor", (v) => `Send the drafted question to ${v} to get the right PO number.`],
  ["po_closed", () => "Ask the buyer why more is being billed to a closed order."],
  ["over_po", () => "Ask the buyer whether the extra was agreed. If it was, approve with a note. If not, send the drafted question."],
  ["unit_price", () => "Ask the buyer whether the new price was agreed. If it was not, send the drafted question."],
  ["amount_unknown", (v) => `Ask ${v} for the amount before tax.`],
  ["receipt_none", () => "Ask the warehouse whether the goods arrived. If they did, record the delivery on the order."],
  ["receipt_short", () => "Ask the warehouse whether the rest has arrived. If it has not, send the drafted question."],
  ["receipt_unclear", () => "Compare the items with the delivery note by hand before deciding."],
  ["receipt_history", () => "Check the earlier invoices on this order by hand before deciding."],
];

export function nextStep(findings: Finding[], vendorName: string | null): string | null {
  const open = new Set(findings.filter((f) => f.status === "review" || f.status === "reject").map((f) => f.code));
  return STEPS.find(([code]) => open.has(code))?.[1](vendorName ?? "the vendor") ?? null;
}
