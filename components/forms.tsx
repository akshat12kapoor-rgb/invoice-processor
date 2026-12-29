"use client";

import { useState } from "react";
import type { PoLine, PurchaseOrder, Receipt, Vendor } from "@/lib/types";
import { EditorFooter, Field, useEditor } from "./editor";
import { billedOf, receivedOf } from "./records";
import { Button, money, Problem } from "./ui";

type FormProps = { onSaved: (id: string) => void; onCancel: () => void };
const frame = "grid gap-5 rounded-xl border border-line-strong bg-surface p-5";

// Each form keeps the record as it was when opened. Its version goes back with the save, so if someone
// else saved in the meantime the server says so instead of overwriting their change.

export function VendorForm({ vendor, onSaved, onCancel }: FormProps & { vendor?: Vendor }) {
  const [start] = useState(vendor);
  const [values, setValues] = useState({ name: start?.name ?? "", gstin: start?.gstin ?? "", email: start?.email ?? "", status: start?.status ?? "pending" });
  const editor = useEditor({ kind: "vendor", action: "save", id: start?.id, version: start?.version }, onSaved);
  const set = (change: Partial<typeof values>) => {
    setValues({ ...values, ...change });
    editor.touched();
  };
  return (
    <form
      noValidate
      aria-label={start ? `Edit ${start.name}` : "Add a vendor"}
      className={frame}
      onSubmit={(e) => {
        e.preventDefault();
        void editor.save(values);
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Vendor name" error={editor.fields.name}>
          {(p) => <input {...p} autoFocus autoComplete="off" value={values.name} onChange={(e) => set({ name: e.target.value })} />}
        </Field>
        <Field label="Approval status" error={editor.fields.status} hint="Only approved vendors can have an invoice approved.">
          {(p) => (
            <select {...p} value={values.status} onChange={(e) => set({ status: e.target.value as Vendor["status"] })}>
              <option value="pending">Approval pending</option>
              <option value="approved">Approved</option>
            </select>
          )}
        </Field>
        <Field label="GSTIN" error={editor.fields.gstin} hint="15 characters. Invoices must show this exact number.">
          {(p) => <input {...p} autoComplete="off" spellCheck={false} value={values.gstin} onChange={(e) => set({ gstin: e.target.value })} />}
        </Field>
        <Field label="Email on file" error={editor.fields.email} hint="Invoices emailed from any other address are held or not opened.">
          {(p) => <input {...p} type="email" autoComplete="off" value={values.email} onChange={(e) => set({ email: e.target.value })} />}
        </Field>
      </div>
      <EditorFooter editor={editor} saveLabel={start ? "Save changes" : "Add vendor"} onCancel={onCancel} />
    </form>
  );
}

type Row = { key: number; id?: string; description: string; quantity: string; unitPrice: string };
const toRow = (l: PoLine, key: number): Row => ({ key, id: l.id, description: l.description, quantity: String(l.quantity), unitPrice: String(l.unitPrice) });
const amount = (r: Row) => Number(r.quantity.replaceAll(",", "")) * Number(r.unitPrice.replaceAll(",", ""));

export function OrderForm({ order, vendors, onSaved, onCancel }: FormProps & { order?: PurchaseOrder; vendors: Vendor[] }) {
  const [start] = useState(order);
  const [values, setValues] = useState({
    number: start?.number ?? "",
    vendorId: start?.vendorId ?? "",
    description: start?.description ?? "",
    status: start?.status ?? "open",
    receiptNeeded: start?.receiptNeeded ?? true,
  });
  const [rows, setRows] = useState<Row[]>(start?.lines.map(toRow) ?? [{ key: 0, description: "", quantity: "", unitPrice: "" }]);
  const editor = useEditor({ kind: "order", action: "save", id: start?.number, version: start?.version }, onSaved);
  const { fields } = editor;
  const set = (change: Partial<typeof values>) => {
    setValues({ ...values, ...change });
    editor.touched();
  };
  const setRow = (key: number, change: Partial<Row>) => {
    setRows(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
    editor.touched();
  };
  const total = rows.reduce((sum, r) => sum + (amount(r) || 0), 0);
  const columns = "md:grid-cols-[1fr_8rem_9rem_8rem_6rem]";
  return (
    <form
      noValidate
      aria-label={start ? `Edit ${start.number}` : "Add a purchase order"}
      className={frame}
      onSubmit={(e) => {
        e.preventDefault();
        void editor.save({ ...values, lines: rows.map(({ id, description, quantity, unitPrice }) => ({ id, description, quantity, unitPrice })) });
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {!start && (
          <Field label="PO number" error={fields.number} hint="This cannot be changed later, because invoices quote it.">
            {(p) => <input {...p} autoFocus autoComplete="off" value={values.number} onChange={(e) => set({ number: e.target.value })} placeholder="PO-2026-1080" />}
          </Field>
        )}
        <Field label="Vendor" error={fields.vendorId}>
          {(p) => (
            <select {...p} autoFocus={Boolean(start)} value={values.vendorId} onChange={(e) => set({ vendorId: e.target.value })}>
              <option value="">Choose a vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="What it is for" error={fields.description}>
          {(p) => <input {...p} autoComplete="off" value={values.description} onChange={(e) => set({ description: e.target.value })} />}
        </Field>
        <Field label="Order status" error={fields.status} hint="Invoices on a closed order are held.">
          {(p) => (
            <select {...p} value={values.status} onChange={(e) => set({ status: e.target.value as PurchaseOrder["status"] })}>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>
          )}
        </Field>
        <Field label="Delivery check" error={fields.receiptNeeded} hint="Goods are paid for only once they are recorded as received.">
          {(p) => (
            <select {...p} value={values.receiptNeeded ? "yes" : "no"} onChange={(e) => set({ receiptNeeded: e.target.value === "yes" })}>
              <option value="yes">Goods: receipt needed</option>
              <option value="no">Service: no receipt needed</option>
            </select>
          )}
        </Field>
      </div>

      <fieldset className="grid min-w-0 gap-3">
        <legend className="mb-2 font-semibold">Items, before GST</legend>
        <div aria-hidden className={`hidden gap-3 text-sm text-muted md:grid ${columns}`}>
          <span>Item</span>
          <span>Quantity</span>
          <span>Rate (₹)</span>
          <span className="text-right">Amount</span>
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className={`grid gap-3 max-md:rounded-lg max-md:border max-md:border-line max-md:p-4 ${columns}`}>
            <Field label={`Item ${i + 1}`} hideLabel error={fields[`lines.${i}.description`]}>
              {(p) => <input {...p} autoComplete="off" value={r.description} onChange={(e) => setRow(r.key, { description: e.target.value })} />}
            </Field>
            <Field label={`Item ${i + 1} quantity`} hideLabel error={fields[`lines.${i}.quantity`]}>
              {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value })} />}
            </Field>
            <Field label={`Item ${i + 1} rate (₹)`} hideLabel error={fields[`lines.${i}.unitPrice`]}>
              {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={r.unitPrice} onChange={(e) => setRow(r.key, { unitPrice: e.target.value })} />}
            </Field>
            <span className="flex min-h-10 items-center text-sm tabular-nums md:justify-end">{amount(r) ? money(amount(r)) : "—"}</span>
            <Button
              tone="quiet"
              disabled={rows.length === 1}
              aria-label={`Remove item ${i + 1}`}
              onClick={() => {
                setRows(rows.filter((x) => x.key !== r.key));
                editor.rowsMoved();
              }}
            >
              Remove
            </Button>
          </div>
        ))}
        {fields.lines && <Problem>{fields.lines}</Problem>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            tone="quiet"
            onClick={() => {
              setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, description: "", quantity: "", unitPrice: "" }]);
              editor.rowsMoved();
            }}
          >
            Add another item
          </Button>
          <p className="text-sm">
            Order value <span className="text-base font-semibold tabular-nums">{money(total)}</span>
          </p>
        </div>
      </fieldset>
      <EditorFooter editor={editor} saveLabel={start ? "Save changes" : "Add purchase order"} onCancel={onCancel} />
    </form>
  );
}

export function ReceiptForm({ order, receipt, onSaved, onCancel }: FormProps & { order: PurchaseOrder; receipt?: Receipt }) {
  const [start] = useState(receipt);
  const [values, setValues] = useState({
    // The date in India, as the server checks it.
    receivedOn: start?.receivedOn ?? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
    reference: start?.reference ?? "",
  });
  const [quantities, setQuantities] = useState<Record<string, string>>(Object.fromEntries(start?.lines.map((l) => [l.lineId, String(l.quantity)]) ?? []));
  const editor = useEditor({ kind: "receipt", action: "save", id: start?.id, orderNumber: order.number, version: start?.version }, onSaved);
  const { fields } = editor;
  const set = (change: Partial<typeof values>) => {
    setValues({ ...values, ...change });
    editor.touched();
  };
  return (
    <form
      noValidate
      aria-label={start ? `Correct delivery ${start.reference}` : "Record a delivery"}
      className={frame}
      onSubmit={(e) => {
        e.preventDefault();
        void editor.save({ ...values, quantities });
      }}
    >
      <h3 className="font-semibold">{start ? `Correct delivery ${start.reference}` : "Record a delivery"}</h3>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Date received" error={fields.receivedOn}>
          {(p) => <input {...p} type="date" autoFocus value={values.receivedOn} onChange={(e) => set({ receivedOn: e.target.value })} />}
        </Field>
        <Field label="Delivery note number" error={fields.reference}>
          {(p) => <input {...p} autoComplete="off" value={values.reference} onChange={(e) => set({ reference: e.target.value })} />}
        </Field>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">Quantity in this delivery</legend>
        {order.lines.map((l) => {
          const other = receivedOf(order, l.id) - (start?.lines.find((x) => x.lineId === l.id)?.quantity ?? 0);
          return (
            <Field
              key={l.id}
              label={l.description}
              error={fields[`quantities.${l.id}`]}
              hint={`${l.quantity.toLocaleString("en-IN")} ordered, ${other.toLocaleString("en-IN")} in other deliveries, ${billedOf(order, l.id).toLocaleString("en-IN")} billed`}
            >
              {(p) => (
                <input
                  {...p}
                  inputMode="decimal"
                  autoComplete="off"
                  value={quantities[l.id] ?? ""}
                  onChange={(e) => {
                    setQuantities({ ...quantities, [l.id]: e.target.value });
                    editor.touched();
                  }}
                />
              )}
            </Field>
          );
        })}
      </fieldset>
      {fields.quantities && <Problem>{fields.quantities}</Problem>}
      <EditorFooter editor={editor} saveLabel={start ? "Save correction" : "Record delivery"} onCancel={onCancel} />
    </form>
  );
}
