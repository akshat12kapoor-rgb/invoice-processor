"use client";

import Link from "next/link";
import { RULES } from "@/lib/rules/config";
import type { Finding, LineCheck, RecordLink, Snapshot } from "@/lib/types";
import { recordHref } from "./records";
import { linkLook, money, Table, Tag, when } from "./ui";

export type Versions = Record<string, number>;

/** Whether a record was changed after this decision used it. Null when it was not, or we cannot tell. */
function changedSince(link: Pick<RecordLink, "kind" | "id">, used: Snapshot | null, versions: Versions): string | null {
  const then = link.kind === "vendor" && used?.vendor?.id === link.id ? used.vendor.version : link.kind === "order" && used?.po?.number === link.id ? used.po.version : null;
  if (then === null) return null;
  const now = versions[`${link.kind}:${link.id}`];
  return now === undefined ? "Deleted since this decision" : now !== then ? "Edited since this decision" : null;
}

export function RecordRef({ link, used, versions, children }: { link: RecordLink; used: Snapshot | null; versions: Versions; children?: React.ReactNode }) {
  const changed = changedSince(link, used, versions);
  return (
    <span className="text-sm">
      <Link href={recordHref(link)} className={linkLook}>
        {children ?? { vendor: `Open ${link.label}`, order: `Open ${link.label}`, run: `Open invoice ${link.label}` }[link.kind]}
      </Link>
      {changed && <span className="block font-medium text-info">{changed}</span>}
    </span>
  );
}

/** What a match or a mismatch means depends on the check, so each has its own words. */
const RESULT: Record<string, [good: string, bad: string]> = {
  arithmetic: ["Adds up", "Does not add up"],
  vendor_approved: ["Approved", "Not approved"],
  vendor_unapproved: ["Approved", "Not approved yet"],
  vendor_unknown: ["Found", "Not on our list"],
  duplicate: ["New", "Already received"],
  duplicate_file: ["New", "Already received"],
  duplicate_number: ["New", "Already received"],
  duplicate_possible: ["Different", "The same or close"],
  po_not_found: ["Found", "Not found"],
  po_closed: ["Open", "Closed"],
  po_none: ["Found", "Not found"],
  po_inferred: ["Clear match", "No match"],
  over_po: ["Within the order", "Over the order"],
  amount_exact: ["Within the order", "Over the order"],
  amount_partial: ["Within the order", "Over the order"],
  within_tolerance: ["Within the limit", "Over the order"],
  unit_price: ["Within the limit", "Above the agreed rate"],
  line_unmatched: ["Found", "Not on the order"],
  receipt_ok: ["Received", "Not all received"],
  receipt_short: ["Received", "Not all received"],
  receipt_none: ["Received", "Not received"],
};

/** Everything one step compared, in one table. */
export function EvidenceTable({ step, findings, used, versions }: { step: string; findings: Finding[]; used: Snapshot | null; versions: Versions }) {
  const rows = findings.flatMap((f, i) => (f.evidence ?? []).map((e, j) => ({ ...e, key: `${i}.${j}`, note: f.status === "note", words: RESULT[f.code] ?? ["Matches", "Does not match"] })));
  if (!rows.length) return null;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <Table
        caption={`Evidence: ${step}`}
        rows={rows}
        rowKey={(e) => e.key}
        columns={[
          { head: "Checked", cell: (e) => <span className="font-medium">{e.label}</span> },
          { head: rows.some((e) => e.source === "email") ? "Invoice or email" : "On the invoice", cell: (e) => e.given ?? (e.matches === false ? "Not shown" : "—") },
          {
            head: "On file",
            cell: (e) => (
              <>
                {e.onFile ?? (e.matches === false ? "Nothing on file" : "—")}
                {e.link && (
                  <span className="mt-0.5 block">
                    <RecordRef link={e.link} used={used} versions={versions} />
                  </span>
                )}
              </>
            ),
          },
          { head: "Result", cell: (e) => (e.matches === null ? "—" : <Tag tone={e.matches ? "ok" : e.note ? "info" : "bad"}>{e.words[e.matches ? 0 : 1]}</Tag>) },
        ]}
      />
    </div>
  );
}

const n = (q: number) => q.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const Diff = ({ tone = "bad", children }: { tone?: "bad" | "info"; children: React.ReactNode }) => (
  <span className={`mt-1 block w-fit rounded px-1.5 py-0.5 font-medium max-md:ml-auto md:ml-auto ${tone === "bad" ? "bg-bad-soft text-bad" : "bg-info-soft text-info"}`}>{children}</span>
);

/** The invoice, the order and the deliveries in one table, from the values saved with the decision. */
export function Comparison({ snapshot, taxable, versions, title }: { snapshot: Snapshot; taxable: number | null; versions: Versions; title: string }) {
  const { po, lines } = snapshot;
  const heading = (
    <div className="border-b border-line px-5 py-4">
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">Records as they were on {when(snapshot.at)}. Later edits do not change what is shown here.</p>
    </div>
  );
  if (!po)
    return (
      <>
        {heading}
        <p className="px-5 py-6 text-sm text-muted">No purchase order was settled on, so there was nothing to compare the items with.</p>
      </>
    );
  const left = Math.round((po.amount - po.billed) * 100) / 100;
  const over = taxable === null ? 0 : Math.round((taxable - left) * 100) / 100;
  const allowed = Math.min((po.amount * RULES.poTolerancePercent) / 100, RULES.poToleranceMax);
  type Row = LineCheck & { key: string };
  return (
    <>
      {heading}
      <Table<Row>
        caption="Invoice, purchase order and deliveries compared, item by item"
        rows={lines.map((l, i) => ({ ...l, key: String(i) }))}
        rowKey={(l) => l.key}
        columns={[
          {
            head: "Item",
            cell: (l) => (
              <>
                <span className="font-medium">{l.description}</span>
                {l.po && l.po.description !== l.description && <span className="block text-muted">On the order: {l.po.description}</span>}
                {!l.po && <span className="mt-1 block w-fit rounded bg-bad-soft px-1.5 py-0.5 font-medium text-bad">Not on the order</span>}
              </>
            ),
          },
          { head: "Invoice", right: true, cell: (l) => `${l.quantity === null ? "Quantity not shown" : n(l.quantity)} at ${money(l.unitPrice)}` },
          {
            head: "Purchase order",
            right: true,
            cell: (l) =>
              l.po ? (
                <>
                  {n(l.po.quantity)} at {money(l.po.unitPrice)}
                  {l.priceTooHigh ? (
                    <Diff>Invoice is {money(l.unitPrice! - l.po.unitPrice)} higher</Diff>
                  ) : (
                    l.unitPrice !== null && Math.abs(l.unitPrice - l.po.unitPrice) >= 0.01 && <Diff tone="info">Rate differs, within the limit</Diff>
                  )}
                </>
              ) : (
                "—"
              ),
          },
          { head: "Billed earlier", right: true, cell: (l) => (l.po ? n(l.billedBefore) : "—") },
          {
            head: "Received",
            right: true,
            cell: (l) =>
              !po.receiptNeeded ? (
                "Not needed"
              ) : !l.po ? (
                "—"
              ) : (
                <>
                  {n(l.received)}
                  {l.notReceived > 0 && <Diff>{n(l.notReceived)} not received</Diff>}
                  {!l.sure && <Diff>Item is not certain</Diff>}
                </>
              ),
          },
        ]}
      />
      <dl className="grid gap-px border-t border-line bg-line text-sm sm:grid-cols-3">
        <div className="bg-surface px-5 py-4">
          <dt className="text-muted">Invoice, before tax</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{taxable === null ? "Not known" : money(taxable)}</dd>
          {over > 0 && (
            <dd className={`mt-1 w-fit rounded px-1.5 py-0.5 font-medium ${over > allowed ? "bg-bad-soft text-bad" : "bg-info-soft text-info"}`}>
              {money(over)} over what is left{over <= allowed && ", within the limit"}
            </dd>
          )}
        </div>
        <div className="bg-surface px-5 py-4">
          <dt className="text-muted">Left on the order</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{money(left)}</dd>
          <dd className="text-muted">
            of {money(po.amount)}. <RecordRef link={{ kind: "order", id: po.number, label: po.number }} used={snapshot} versions={versions} />
          </dd>
        </div>
        <div className="bg-surface px-5 py-4">
          <dt className="text-muted">Deliveries</dt>
          <dd className="mt-1">
            {!po.receiptNeeded
              ? "Not needed, this order is for a service"
              : po.receipts.length
                ? po.receipts.map((r) => (
                    <span key={r.id} className="block">
                      {r.reference}{po.lines.length === 1 && `: ${n(r.lines.reduce((sum, l) => sum + l.quantity, 0))}`}, received {new Date(r.receivedOn).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                    </span>
                  ))
                : "None recorded"}
          </dd>
        </div>
      </dl>
    </>
  );
}
