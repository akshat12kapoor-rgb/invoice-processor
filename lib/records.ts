import type { PoolClient } from "pg";
import { getPos, getVendors, lockDecisions, transaction } from "./db";
import { orderKey } from "./rules";
import {
  describeOrder,
  describeReceipt,
  describeVendor,
  diff,
  orderRefusal,
  orderWarnings,
  parseOrder,
  parseReceipt,
  parseVendor,
  receiptWarnings,
  vendorWarnings,
  type Errors,
  type Parsed,
} from "./rules/records";
import type { FieldChange, RecordChange, RecordKind, Warning } from "./types";

/** Why an edit was not saved. `fields` marks what to correct; `warnings` must each be confirmed. */
export class RecordError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly extra: { fields?: Errors; warnings?: Warning[] } = {},
  ) {
    super(message);
  }
}

export type Edit = {
  kind: RecordKind;
  action: "save" | "delete";
  /** Vendor id, PO number or receipt id. Empty when adding. */
  id?: string;
  /** For receipts: the PO they belong to. */
  orderNumber?: string;
  /** The version the person was looking at. */
  version?: number;
  values?: Record<string, unknown>;
  reason?: string;
  confirmed?: string[];
};

/** Today in India, where the buyer works. */
export const today = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * Every edit to a vendor, order or receipt comes through here. It takes the same lock as decisions, so no
 * invoice is ever judged against a half-made change, and it saves the edit and its history together.
 */
export async function editRecord(edit: Edit): Promise<{ id: string }> {
  const reason = (edit.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  return transaction(async (c) => {
    await lockDecisions(c);
    const work = { vendor: editVendor, order: editOrder, receipt: editReceipt }[edit.kind];
    return work(c, edit, reason);
  });
}

function checked<T>(parsed: Parsed<T>, reason: string): T {
  const fields: Errors = { ...parsed.errors, ...(reason.length < 3 ? { reason: "Say why, so others can follow the history" } : {}) };
  if (Object.keys(fields).length) throw new RecordError("Please correct the marked fields", 400, { fields });
  return parsed.value as T;
}

function needsReason(reason: string) {
  checked({ value: null }, reason);
}

function sameVersion(edit: Edit, current: number) {
  if (edit.version !== current) throw new RecordError("Someone changed this record since you opened it. Reload to see the latest version, then make your change again.", 409);
}

function confirmed(edit: Edit, warnings: Warning[]) {
  if (warnings.some((w) => !edit.confirmed?.includes(w.code)))
    throw new RecordError("Please confirm before saving", 409, { warnings });
}

async function log(c: PoolClient, kind: RecordKind, recordId: string, label: string, action: RecordChange["action"], changes: FieldChange[], reason: string) {
  await c.query("insert into record_changes (kind, record_id, label, action, changes, reason) values ($1,$2,$3,$4,$5,$6)", [
    kind,
    recordId,
    label,
    action,
    JSON.stringify(changes),
    reason,
  ]);
}

const exists = async (c: PoolClient, sql: string, params: unknown[]) => Boolean((await c.query(`select 1 from ${sql} limit 1`, params)).rowCount);
const nothingChanged = () => new RecordError("Nothing has changed, so there is nothing to save");

// ---------------------------------------------------------------- vendors

async function editVendor(c: PoolClient, edit: Edit, reason: string) {
  const vendors = await getVendors(c);
  const old = edit.id ? vendors.find((v) => v.id === edit.id) : null;
  if (edit.id && !old) throw new RecordError("This vendor no longer exists", 404);

  if (edit.action === "delete") {
    if (!old) throw new RecordError("Choose a vendor to delete");
    needsReason(reason);
    sameVersion(edit, old.version);
    if (await exists(c, "pos where vendor_id = $1", [old.id])) throw new RecordError(`${old.name} has purchase orders, so it cannot be deleted. You can set it to "approval pending" instead.`, 409);
    if (await exists(c, "runs where vendor_id = $1", [old.id])) throw new RecordError(`Invoices depend on ${old.name}, so it cannot be deleted. You can set it to "approval pending" instead.`, 409);
    await log(c, "vendor", old.id, old.name, "deleted", diff(describeVendor(old), null), reason);
    await c.query("delete from vendors where id = $1", [old.id]);
    return { id: old.id };
  }

  const v = checked(parseVendor(edit.values ?? {}), reason);
  const others = vendors.filter((x) => x.id !== old?.id);
  const fields: Errors = {};
  const sameEmail = others.find((x) => x.email.toLowerCase() === v.email);
  const sameGstin = others.find((x) => x.gstin === v.gstin);
  if (sameEmail) fields.email = `This address is already on file for ${sameEmail.name}. Each vendor needs its own, or the sender check could not tell them apart`;
  if (sameGstin) fields.gstin = `This GSTIN is already on file for ${sameGstin.name}`;
  if (Object.keys(fields).length) throw new RecordError("Please correct the marked fields", 400, { fields });

  if (!old) {
    const base = v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "vendor";
    let id = base;
    for (let n = 2; id === "new" || vendors.some((x) => x.id === id); n++) id = `${base}-${n}`;
    await c.query("insert into vendors (id, name, gstin, email, status) values ($1,$2,$3,$4,$5)", [id, v.name, v.gstin, v.email, v.status]);
    await log(c, "vendor", id, v.name, "added", diff(null, describeVendor(v)), reason);
    return { id };
  }
  sameVersion(edit, old.version);
  const changes = diff(describeVendor(old), describeVendor(v));
  if (!changes.length) throw nothingChanged();
  confirmed(edit, vendorWarnings(old, v));
  await c.query("update vendors set name = $2, gstin = $3, email = $4, status = $5, version = version + 1, updated_at = now() where id = $1", [old.id, v.name, v.gstin, v.email, v.status]);
  await log(c, "vendor", old.id, v.name, "edited", changes, reason);
  return { id: old.id };
}

// ---------------------------------------------------------------- purchase orders

async function editOrder(c: PoolClient, edit: Edit, reason: string) {
  const [orders, vendors] = [await getPos(c), await getVendors(c)];
  const name = (id: string) => vendors.find((v) => v.id === id)?.name ?? id;
  const old = edit.id ? orders.find((p) => p.number === edit.id) : null;
  if (edit.id && !old) throw new RecordError("This order no longer exists", 404);
  const hasInvoices = Boolean(old) && (await exists(c, "runs where po_number = $1", [old!.number]));

  if (edit.action === "delete") {
    if (!old) throw new RecordError("Choose an order to delete");
    needsReason(reason);
    sameVersion(edit, old.version);
    if (hasInvoices) throw new RecordError(`Invoices depend on ${old.number}, so it cannot be deleted. You can close it instead.`, 409);
    if (old.receipts.length) throw new RecordError(`Deliveries are recorded on ${old.number}, so it cannot be deleted. You can close it instead.`, 409);
    await log(c, "order", old.number, old.number, "deleted", diff(describeOrder(old, name(old.vendorId)), null), reason);
    await c.query("delete from pos where number = $1", [old.number]);
    return { id: old.number };
  }

  // The number identifies the order on invoices, so it is fixed once added.
  const o = checked(parseOrder({ ...edit.values, ...(old ? { number: old.number } : {}) }, old?.lines), reason);
  const fields: Errors = {};
  if (!vendors.some((v) => v.id === o.vendorId)) fields.vendorId = "Choose a vendor from the list";
  const same = orders.find((p) => p.number !== old?.number && orderKey(p.number) === orderKey(o.number));
  if (same) fields.number = `This is the same number as ${same.number}`;
  if (Object.keys(fields).length) throw new RecordError("Please correct the marked fields", 400, { fields });

  if (!old) {
    await c.query("insert into pos (number, vendor_id, description, amount, status, lines, receipt_needed) values ($1,$2,$3,$4,$5,$6,$7)", [
      o.number, o.vendorId, o.description, o.amount, o.status, JSON.stringify(o.lines), o.receiptNeeded,
    ]);
    await log(c, "order", o.number, o.number, "added", diff(null, describeOrder(o, name(o.vendorId))), reason);
    return { id: o.number };
  }
  sameVersion(edit, old.version);
  const refusal = orderRefusal(old, o, hasInvoices);
  if (refusal) throw new RecordError(refusal, 409);
  const changes = diff(describeOrder(old, name(old.vendorId)), describeOrder(o, name(o.vendorId)));
  if (!changes.length) throw nothingChanged();
  confirmed(edit, orderWarnings(old, o));
  await c.query(
    "update pos set vendor_id = $2, description = $3, amount = $4, status = $5, lines = $6, receipt_needed = $7, version = version + 1, updated_at = now() where number = $1",
    [old.number, o.vendorId, o.description, o.amount, o.status, JSON.stringify(o.lines), o.receiptNeeded],
  );
  await log(c, "order", old.number, old.number, "edited", changes, reason);
  return { id: old.number };
}

// ---------------------------------------------------------------- receipts

async function editReceipt(c: PoolClient, edit: Edit, reason: string) {
  const po = (await getPos(c)).find((p) => p.number === edit.orderNumber);
  if (!po) throw new RecordError("This order no longer exists", 404);
  const old = edit.id ? po.receipts.find((r) => r.id === edit.id) : null;
  if (edit.id && !old) throw new RecordError("This delivery no longer exists", 404);
  const bumpOrder = () => c.query("update pos set version = version + 1, updated_at = now() where number = $1", [po.number]);

  if (edit.action === "delete") {
    if (!old) throw new RecordError("Choose a delivery to delete");
    needsReason(reason);
    sameVersion(edit, old.version);
    if (receiptWarnings(po, null, old.id).length) throw new RecordError("Approved invoices rely on this delivery, so it cannot be deleted. Correct the quantity instead.", 409);
    await log(c, "receipt", po.number, `Delivery ${old.reference}`, "deleted", diff(describeReceipt(old, po), null), reason);
    await c.query("delete from receipts where id = $1", [old.id]);
    await bumpOrder();
    return { id: po.number };
  }

  if (!old && !po.receiptNeeded) throw new RecordError(`${po.number} is marked "no receipt needed". Change that on the order first.`, 409);
  const r = checked(parseReceipt(edit.values ?? {}, po, today(), old?.id), reason);
  if (old) sameVersion(edit, old.version);
  const changes = diff(old ? describeReceipt(old, po) : null, describeReceipt(r, po));
  if (!changes.length) throw nothingChanged();
  confirmed(edit, receiptWarnings(po, r, old?.id));
  if (old) await c.query("update receipts set received_on = $2, reference = $3, lines = $4, version = version + 1 where id = $1", [old.id, r.receivedOn, r.reference, JSON.stringify(r.lines)]);
  else await c.query("insert into receipts (po_number, received_on, reference, lines) values ($1,$2,$3,$4)", [po.number, r.receivedOn, r.reference, JSON.stringify(r.lines)]);
  await log(c, "receipt", po.number, `Delivery ${r.reference}`, old ? "edited" : "added", changes, reason);
  await bumpOrder();
  return { id: po.number };
}
