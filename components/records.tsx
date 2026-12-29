"use client";

import Link from "next/link";
import type { RULES } from "@/lib/rules/config";
import type { PurchaseOrder, RecordChange, RecordLink, Vendor } from "@/lib/types";
import { Badge, Empty, linkLook, money, Tag, useLive, when } from "./ui";

export type InvoiceRow = { id: string; vendorId: string; poNumber: string | null; number: string | null; taxable: number | null; status: string; final_status: string | null; fraud: boolean; at: string };
export type Records = { vendors: Vendor[]; orders: PurchaseOrder[]; changes: RecordChange[]; invoices: InvoiceRow[]; rules: typeof RULES };

export const useRecords = () => useLive<Records>("/api/records", () => 5000);

export const recordHref = (l: Pick<RecordLink, "kind" | "id">) =>
  ({ vendor: "/records/vendors/", order: "/records/orders/", run: "/runs/" })[l.kind] + encodeURIComponent(l.id);

export const VendorStatus = ({ status }: { status: Vendor["status"] }) => <Tag tone={status === "approved" ? "ok" : "warn"}>{status === "approved" ? "Approved" : "Approval pending"}</Tag>;

const sum = (list: number[]) => Math.round(list.reduce((a, b) => a + b, 0) * 1000) / 1000;
export const receivedOf = (po: PurchaseOrder, lineId: string) => sum(po.receipts.flatMap((r) => r.lines.filter((l) => l.lineId === lineId).map((l) => l.quantity)));
export const billedOf = (po: PurchaseOrder, lineId: string) => sum(po.billedLines.filter((l) => l.lineId === lineId).map((l) => l.quantity ?? 0));

export function DeliveryStatus({ po }: { po: PurchaseOrder }) {
  if (!po.receiptNeeded) return <Tag>Not needed</Tag>;
  if (!po.receipts.length) return <Tag tone="warn">Nothing received</Tag>;
  return po.lines.every((l) => receivedOf(po, l.id) >= l.quantity) ? <Tag tone="ok">Received in full</Tag> : <Tag tone="info">Part received</Tag>;
}

export function InvoiceList({ rows, empty }: { rows: InvoiceRow[]; empty: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
          <span>
            <Link href={`/runs/${r.id}`} className={linkLook}>
              {r.number ?? "No number"}
            </Link>
            <span className="block text-muted">
              {when(r.at)}
              {r.poNumber && `, ${r.poNumber}`}
            </span>
          </span>
          <span className="flex items-center gap-3">
            <span className="tabular-nums">{r.taxable === null ? "Amount unknown" : `${money(r.taxable)} before GST`}</span>
            <Badge run={r} />
          </span>
        </li>
      ))}
    </ul>
  );
}

const ACTION = { added: "added", edited: "changed", deleted: "deleted" };

/** Every edit, newest first: what it was, what it became, why and when. */
export function History({ changes, showRecord, existing }: { changes: RecordChange[]; showRecord?: boolean; existing?: (c: RecordChange) => boolean }) {
  if (!changes.length) return <Empty>No changes since the demo records were loaded.</Empty>;
  return (
    <ol className="divide-y divide-line text-sm">
      {changes.map((c) => {
        const target = recordHref({ kind: c.kind === "vendor" ? "vendor" : "order", id: c.recordId });
        const name = c.kind === "receipt" ? `${c.label} on ${c.recordId}` : c.label;
        return (
          <li key={c.id} className="grid gap-2 px-5 py-4">
            <div className="flex flex-wrap justify-between gap-x-4">
              <p className="font-medium">
                {showRecord && existing?.(c) ? (
                  <Link href={target} className={linkLook}>
                    {name}
                  </Link>
                ) : (
                  name
                )}{" "}
                {ACTION[c.action]}
              </p>
              <time dateTime={c.at} className="text-muted">
                {when(c.at)}
              </time>
            </div>
            <dl className="grid gap-1.5">
              {c.changes.map((f) => (
                <div key={f.field} className="grid gap-x-4 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-muted">{f.field}</dt>
                  <dd className="min-w-0 break-words">
                    {f.old !== null && (
                      <>
                        <span className="sr-only">Was </span>
                        <del className="text-muted">{f.old}</del>
                      </>
                    )}
                    {f.old !== null && f.new !== null && <span aria-hidden> → </span>}
                    {f.new !== null ? (
                      <>
                        {f.old !== null && <span className="sr-only">, now </span>}
                        <span className="font-medium">{f.new}</span>
                      </>
                    ) : (
                      <span> (removed)</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p>
              <span className="text-muted">Reason:</span> {c.reason}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
