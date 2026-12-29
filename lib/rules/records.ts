import type { FieldChange, PoLine, PurchaseOrder, Receipt, Vendor, Warning } from "../types";
import { billedFor, receivedFor } from "./lines";
import { inr, itemKey, normaliseRef, qty, round2, round3 } from "./text";

// Checks for people's edits. Pure functions only: lib/records.ts looks things up and saves.

export type Errors = Record<string, string>;
export type Parsed<T> = { value: T; errors?: undefined } | { errors: Errors; value?: undefined };
type Raw = Record<string, unknown>;

const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const finish = <T>(value: T, errors: Errors): Parsed<T> => (Object.keys(errors).length ? { errors } : { value });

/** Accepts "1,200.50" or 1200.5. Returns null for anything else, including too many decimals. */
function number(v: unknown, decimals: number): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.replace(/[,\s]/g, "") : "";
  if (!new RegExp(`^\\d{1,9}(\\.\\d{1,${decimals}})?$`).test(s)) return null;
  return Number(s);
}

// ---------------------------------------------------------------- vendors

export type VendorInput = Pick<Vendor, "name" | "gstin" | "email" | "status">;

export function parseVendor(raw: Raw): Parsed<VendorInput> {
  const errors: Errors = {};
  const name = text(raw.name);
  const gstin = text(raw.gstin).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const email = text(raw.email).toLowerCase();
  if (name.length < 2 || name.length > 120) errors.name = "Enter the vendor's name, up to 120 characters";
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) errors.gstin = "A GSTIN has 15 characters, like 27AAAAS1111A1Z1";
  // Plain characters only, which also stops a masked address (a•••@example.com) from being saved.
  if (email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) errors.email = "Enter one email address, like accounts@example.com";
  if (raw.status !== "approved" && raw.status !== "pending") errors.status = "Choose a status";
  return finish({ name, gstin, email, status: raw.status as Vendor["status"] }, errors);
}

export const describeVendor = (v: VendorInput): Raw => ({
  Name: v.name,
  GSTIN: v.gstin,
  "Email on file": v.email,
  "Approval status": v.status === "approved" ? "Approved" : "Approval pending",
});

export function vendorWarnings(old: VendorInput | null, next: VendorInput): Warning[] {
  if (!old) return [];
  const call = `Changed vendor details are a common way to steal payments. Call ${old.name} on a number you already have, not one from an email, and confirm it first.`;
  const out: Warning[] = [];
  if (old.email.toLowerCase() !== next.email) out.push({ code: "email", text: `You are changing the email on file from ${old.email} to ${next.email}. ${call}` });
  if (old.gstin !== next.gstin) out.push({ code: "gstin", text: `You are changing the GSTIN from ${old.gstin} to ${next.gstin}. ${call}` });
  return out;
}

// ---------------------------------------------------------------- purchase orders

export type OrderInput = Pick<PurchaseOrder, "number" | "vendorId" | "description" | "status" | "receiptNeeded" | "lines"> & { amount: number };

/** `existing` lines keep their ids, so receipts and past invoices stay attached. New lines get the next unused id. */
export function parseOrder(raw: Raw, existing: PoLine[] = []): Parsed<OrderInput> {
  const errors: Errors = {};
  const orderNumber = text(raw.number).toUpperCase();
  const description = text(raw.description);
  if (!/^(?=.*\d)[A-Z0-9][A-Z0-9-]{2,29}$/.test(orderNumber)) errors.number = "Use letters, numbers and hyphens, like PO-2026-1041";
  if (!text(raw.vendorId)) errors.vendorId = "Choose a vendor";
  if (!description || description.length > 200) errors.description = "Say what the order is for, up to 200 characters";
  if (raw.status !== "open" && raw.status !== "closed") errors.status = "Choose a status";
  if (typeof raw.receiptNeeded !== "boolean") errors.receiptNeeded = "Say whether a receipt is needed";

  const rows = Array.isArray(raw.lines) ? (raw.lines as Raw[]) : [];
  if (!rows.length) errors.lines = "Add at least one item";
  if (rows.length > 50) errors.lines = "An order can have up to 50 items";
  let nextId = Math.max(0, ...existing.map((l) => Number(l.id.slice(1)) || 0)) + 1;
  const seen = new Set<string>();
  const lines = rows.slice(0, 50).map((row, i): PoLine => {
    const item = text(row?.description);
    const quantity = number(row?.quantity, 3);
    const unitPrice = number(row?.unitPrice, 2);
    if (!itemKey(item) || item.length > 200) errors[`lines.${i}.description`] = "Name the item";
    else if (seen.has(itemKey(item))) errors[`lines.${i}.description`] = "This item is already on the order. Two lines with the same name cannot be told apart";
    seen.add(itemKey(item));
    if (!quantity) errors[`lines.${i}.quantity`] = "Enter a quantity above 0";
    if (!unitPrice) errors[`lines.${i}.unitPrice`] = "Enter a rate above 0";
    const known = existing.some((l) => l.id === row?.id);
    return { id: known ? String(row.id) : `l${nextId++}`, description: item, quantity: quantity ?? 0, unitPrice: unitPrice ?? 0 };
  });
  if (new Set(lines.map((l) => l.id)).size !== lines.length) errors.lines = "The same item was sent twice. Reload and try again";
  const amount = round2(lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0));
  if (amount > 99_999_999_999) errors.lines = "The order is too large";
  return finish(
    { number: orderNumber, vendorId: text(raw.vendorId), description, status: raw.status as PurchaseOrder["status"], receiptNeeded: raw.receiptNeeded === true, lines, amount },
    errors,
  );
}

export function describeOrder(o: OrderInput | PurchaseOrder, vendorName: string): Raw {
  return {
    Vendor: vendorName,
    Description: o.description,
    Status: o.status === "open" ? "Open" : "Closed",
    "Receipt needed": o.receiptNeeded ? "Yes" : "No",
    "Order value": inr(o.amount),
    ...Object.fromEntries(o.lines.map((l) => [`Item ${l.id.slice(1)}`, `${l.description}: ${qty(l.quantity)} at ${inr(l.unitPrice)}`])),
  };
}

const used = (po: PurchaseOrder, lineId: string) => billedFor(po, lineId) > 0 || receivedFor(po, lineId) > 0;

/** Changes that would break the link between an order and invoices or deliveries already recorded. */
export function orderRefusal(old: PurchaseOrder, next: OrderInput, hasInvoices: boolean): string | null {
  if (hasInvoices && old.vendorId !== next.vendorId) return "Invoices are already recorded on this order, so it cannot move to another vendor.";
  const removed = old.lines.find((l) => used(old, l.id) && !next.lines.some((n) => n.id === l.id));
  return removed ? `"${removed.description}" has already been billed or received, so it cannot be removed.` : null;
}

export function orderWarnings(old: PurchaseOrder | null, next: OrderInput): Warning[] {
  if (!old) return [];
  const out: Warning[] = [];
  if (next.amount < old.billed && next.amount !== old.amount)
    out.push({ code: "below_billed", text: `The order would be worth ${inr(next.amount)}, but ${inr(old.billed)} has already been billed. It would be overspent by ${inr(round2(old.billed - next.amount))}.` });
  for (const l of next.lines) {
    const was = old.lines.find((o) => o.id === l.id);
    if (!was) continue;
    const [billed, received] = [billedFor(old, l.id), receivedFor(old, l.id)];
    if (l.quantity < was.quantity && l.quantity < billed) out.push({ code: `line_billed_${l.id}`, text: `"${l.description}" would be ${qty(l.quantity)}, but ${qty(billed)} have already been billed.` });
    if (l.quantity < was.quantity && l.quantity < received) out.push({ code: `line_received_${l.id}`, text: `"${l.description}" would be ${qty(l.quantity)}, but ${qty(received)} have already been received.` });
    if (itemKey(was.description) !== itemKey(l.description) && used(old, l.id))
      out.push({ code: `line_renamed_${l.id}`, text: `"${was.description}" would become "${l.description}". What was already billed and received will count towards the new name.` });
  }
  if (old.receiptNeeded && !next.receiptNeeded) out.push({ code: "receipts_off", text: "Invoices on this order would no longer be checked against deliveries. Do this only for services." });
  return out;
}

// ---------------------------------------------------------------- receipts

export type ReceiptInput = Pick<Receipt, "receivedOn" | "reference" | "lines">;

/** `today` is the date in India, as YYYY-MM-DD. */
export function parseReceipt(raw: Raw, po: PurchaseOrder, today: string, receiptId?: string): Parsed<ReceiptInput> {
  const errors: Errors = {};
  const receivedOn = text(raw.receivedOn);
  const reference = text(raw.reference);
  const real = /^20\d{2}-\d{2}-\d{2}$/.test(receivedOn) && !Number.isNaN(Date.parse(receivedOn)) && new Date(receivedOn).toISOString().startsWith(receivedOn);
  if (!real) errors.receivedOn = "Enter the date it arrived";
  else if (receivedOn > today) errors.receivedOn = "This date is in the future. Record a delivery only once it has arrived";
  if (!normaliseRef(reference) || reference.length > 60) errors.reference = "Enter the delivery note number";
  else if (po.receipts.some((r) => r.id !== receiptId && normaliseRef(r.reference) === normaliseRef(reference)))
    errors.reference = "This delivery note is already recorded on this order";

  const given = (raw.quantities ?? {}) as Raw;
  const lines: Receipt["lines"] = [];
  for (const l of po.lines) {
    const v = given[l.id];
    if (v === undefined || v === null || v === "") continue;
    const quantity = number(v, 3);
    if (quantity === null) errors[`quantities.${l.id}`] = "Enter a number, or leave it empty";
    else if (quantity > 0) lines.push({ lineId: l.id, quantity });
  }
  if (!lines.length && !Object.keys(errors).some((k) => k.startsWith("quantities"))) errors.quantities = "Enter the quantity received for at least one item";
  return finish({ receivedOn, reference, lines }, errors);
}

export const describeReceipt = (r: ReceiptInput, po: PurchaseOrder): Raw => ({
  "Date received": r.receivedOn,
  "Delivery note": r.reference,
  ...Object.fromEntries(r.lines.map((l) => [po.lines.find((p) => p.id === l.lineId)?.description ?? "Removed item", `${qty(l.quantity)} received`])),
});

/** `next` is null when the receipt is being deleted. */
export function receiptWarnings(po: PurchaseOrder, next: ReceiptInput | null, receiptId?: string): Warning[] {
  const out: Warning[] = [];
  for (const l of po.lines) {
    const before = receivedFor(po, l.id);
    const after = round3(receivedFor(po, l.id, receiptId) + (next?.lines.find((x) => x.lineId === l.id)?.quantity ?? 0));
    const billed = billedFor(po, l.id);
    if (after > before && after > l.quantity) out.push({ code: `over_ordered_${l.id}`, text: `"${l.description}": ${qty(after)} would be received in total, but only ${qty(l.quantity)} were ordered.` });
    if (after < before && after < billed) out.push({ code: `below_billed_${l.id}`, text: `"${l.description}": ${qty(after)} would be received in total, but approved invoices already bill ${qty(billed)}.` });
  }
  return out;
}

// ---------------------------------------------------------------- history

/** The fields that differ, ready to show in the change history. */
export function diff(old: Raw | null, next: Raw | null): FieldChange[] {
  const fields = [...new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])];
  return fields
    .map((field) => ({ field, old: (old?.[field] as string) ?? null, new: (next?.[field] as string) ?? null }))
    .filter((c) => c.old !== c.new);
}
