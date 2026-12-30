"use client";

import Link from "next/link";
import { RULES } from "@/lib/rules/config";
import type { Finding, LineCheck, RecordLink, Snapshot } from "@/lib/types";
import { recordHref } from "./records";
import { Card, CardTitle, linkLook, money, shortDay, Table, Tag, when } from "./ui";

export type Versions = Record<string, number>;

/** Whether a record was changed after this decision used it. Null when it was not, or we cannot tell. */
function changedSince(link: Pick<RecordLink, "kind" | "id">, used: Snapshot | null, versions: Versions): string | null {
  const then = link.kind === "vendor" && used?.vendor?.id === link.id ? used.vendor.version : link.kind === "order" && used?.po?.number === link.id ? used.po.version : null;
  if (then === null) return null;
  const now = versions[`${link.kind}:${link.id}`];
  return now === undefined ? "Deleted since this decision" : now !== then ? "Edited since this decision" : null;
}

export function RecordRef({ link, used, versions }: { link: RecordLink; used: Snapshot | null; versions: Versions }) {
  const changed = changedSince(link, used, versions);
  return (
    <span>
      <Link href={recordHref(link)} className={linkLook}>
        Open {link.kind === "run" && "invoice "}
        {link.label}
      </Link>
      {changed && <span className="ml-2 font-medium text-info">{changed}</span>}
    </span>
  );
}

/** Each record once, however many values came from it. */
export function RecordRefs({ links, used, versions }: { links: (RecordLink | undefined)[]; used: Snapshot | null; versions: Versions }) {
  const unique = [...new Map(links.flatMap((l) => (l ? [[`${l.kind}:${l.id}`, l] as const] : []))).values()];
  return unique.map((l) => <RecordRef key={l.kind + l.id} link={l} used={used} versions={versions} />);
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

/** Everything one step compared, in one table, with the records it came from underneath. */
export function EvidenceTable({ step, findings, used, versions }: { step: string; findings: Finding[]; used: Snapshot | null; versions: Versions }) {
  const rows = findings.flatMap((f, i) => (f.evidence ?? []).map((e, j) => ({ ...e, key: `${i}.${j}`, note: f.status === "note", words: RESULT[f.code] ?? ["Matches", "Does not match"] })));
  if (!rows.length) return null;
  return (
    <div className="grid gap-2">
      <div className="overflow-hidden rounded border border-line bg-surface">
        <Table
          cards="narrow"
          caption={`Evidence: ${step}`}
          rows={rows}
          rowKey={(e) => e.key}
          columns={[
            { head: "Checked", cell: (e) => <span className="font-medium">{e.label}</span> },
            { head: rows.some((e) => e.source === "email") ? "Invoice or email" : "On the invoice", cell: (e) => e.given ?? (e.matches === false ? "Not shown" : "—") },
            { head: "On file", cell: (e) => e.onFile ?? (e.matches === false ? "Nothing on file" : "—") },
            { head: "Result", cell: (e) => (e.matches === null ? "—" : <Tag tone={e.matches ? "ok" : e.note ? "info" : "bad"}>{e.words[e.matches ? 0 : 1]}</Tag>) },
          ]}
        />
      </div>
      {rows.some((e) => e.link) && (
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          <RecordRefs links={rows.map((e) => e.link)} used={used} versions={versions} />
        </p>
      )}
    </div>
  );
}

const n = (q: number) => q.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const Sub = ({ children }: { children: React.ReactNode }) => <span className="block text-muted">{children}</span>;
const Diff = ({ tone = "bad", children }: { tone?: "bad" | "info"; children: React.ReactNode }) => (
  <span className={`block font-semibold ${tone === "bad" ? "text-bad" : "text-info"}`}>{children}</span>
);

/** The invoice, the order and the deliveries in one table, from the values saved with the decision. */
export function Comparison({ snapshot, taxable, versions, title }: { snapshot: Snapshot; taxable: number | null; versions: Versions; title: string }) {
  const { po, lines } = snapshot;
  if (!po) return null; // the checks already say that no order was found
  const left = Math.round((po.amount - po.billed) * 100) / 100;
  const over = taxable === null ? 0 : Math.round((taxable - left) * 100) / 100;
  const allowed = Math.min((po.amount * RULES.poTolerancePercent) / 100, RULES.poToleranceMax);
  const rows: { key: string; line: LineCheck | null }[] = [...lines.map((line, i) => ({ key: String(i), line })), { key: "total", line: null }];
  return (
    <Card>
      <CardTitle aside={<RecordRef link={{ kind: "order", id: po.number, label: po.number }} used={snapshot} versions={versions} />}>{title}</CardTitle>
      <Table
        cards="never"
        caption="Invoice, purchase order and deliveries compared, item by item"
        rows={rows}
        rowKey={(r) => r.key}
        columns={[
          {
            head: "Item",
            cell: ({ line: l }) =>
              l ? (
                <>
                  <span className="font-medium">{l.description}</span>
                  {l.po && l.po.description !== l.description && <Sub>On the order: {l.po.description}</Sub>}
                  {!l.po && <Diff>Not on the order</Diff>}
                </>
              ) : (
                <span className="font-medium">Total before tax</span>
              ),
          },
          {
            head: "Invoice",
            right: true,
            cell: ({ line: l }) =>
              l ? (
                <>
                  {l.quantity === null ? "Quantity not shown" : n(l.quantity)}
                  <Sub>at {money(l.unitPrice)}</Sub>
                </>
              ) : (
                <>
                  {taxable === null ? "Not known" : money(taxable)}
                  {over > 0 && (
                    <Diff tone={over > allowed ? "bad" : "info"}>
                      {money(over)} over{over <= allowed && ", within the limit"}
                    </Diff>
                  )}
                </>
              ),
          },
          {
            head: "Order",
            right: true,
            cell: ({ line: l }) =>
              !l ? (
                <>
                  {money(left)} left
                  {left !== po.amount && <Sub>of {money(po.amount)}</Sub>}
                </>
              ) : l.po ? (
                <>
                  {n(l.po.quantity)}
                  <Sub>at {money(l.po.unitPrice)}</Sub>
                  {l.priceTooHigh ? (
                    <Diff>Invoice is {money(l.unitPrice! - l.po.unitPrice)} higher</Diff>
                  ) : (
                    l.unitPrice !== null && Math.abs(l.unitPrice - l.po.unitPrice) >= 0.01 && <Diff tone="info">Rate differs, within the limit</Diff>
                  )}
                  {l.billedBefore > 0 && <Sub>{n(l.billedBefore)} billed earlier</Sub>}
                </>
              ) : (
                "—"
              ),
          },
          {
            head: "Received",
            right: true,
            cell: ({ line: l }) =>
              !l ? (
                ""
              ) : !po.receiptNeeded ? (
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
      <p className="border-t border-line px-4 py-2.5 text-muted">
        {po.receiptNeeded
          ? po.receipts.length
            ? `Deliveries: ${po.receipts.map((r) => `${r.reference} on ${shortDay(r.receivedOn)}${po.lines.length === 1 ? ` (${n(r.lines.reduce((sum, l) => sum + l.quantity, 0))})` : ""}`).join(", ")}. `
            : "No deliveries were recorded. "
          : "This order is for a service, so no delivery is needed. "}
        Records as they were on {when(snapshot.at)}. Later edits do not change what is shown here.
      </p>
    </Card>
  );
}
