"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { DeliveryStatus, History, useRecords, VendorStatus, type Records } from "@/components/records";
import { api, Button, Card, Empty, linkLook, Loading, money, PageHeader, Problem, requirePasscode, Stale, Table, Tag } from "@/components/ui";

const TABS = [
  { id: "vendors", label: "Vendors" },
  { id: "orders", label: "Purchase orders" },
  { id: "rules", label: "Rules" },
  { id: "history", label: "Change history" },
];
const addLook = "inline-flex min-h-10 items-center rounded-lg bg-ink px-4 text-sm font-semibold text-white hover:bg-black";

export default function RecordsPage() {
  const { tab } = useParams<{ tab: string }>();
  const { data, error, reload } = useRecords();
  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader title="Records" about="What every invoice is checked against. Open a record to see or change it.">
        {tab === "vendors" && (
          <Link href="/records/vendors/new" className={addLook}>
            Add vendor
          </Link>
        )}
        {tab === "orders" && (
          <Link href="/records/orders/new" className={addLook}>
            Add purchase order
          </Link>
        )}
      </PageHeader>
      <nav aria-label="Records" className="flex flex-wrap gap-x-1 border-b border-line">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/records/${t.id}`}
            aria-current={t.id === tab ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${t.id === tab ? "border-ink font-semibold" : "border-transparent text-muted hover:text-ink"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Stale error={error} />
          {tab === "vendors" && <Vendors data={data} />}
          {tab === "orders" && <Orders data={data} />}
          {tab === "rules" && <Rules rules={data.rules} />}
          {tab === "history" && (
            <Card>
              <History
                changes={data.changes}
                showRecord
                existing={(c) => (c.kind === "vendor" ? data.vendors.some((v) => v.id === c.recordId) : data.orders.some((o) => o.number === c.recordId))}
              />
            </Card>
          )}
          {!TABS.some((t) => t.id === tab) && <Card><Empty>There is no such page. Choose one of the tabs above.</Empty></Card>}
          <Reset reload={reload} />
        </>
      )}
    </div>
  );
}

function Vendors({ data }: { data: Records }) {
  if (!data.vendors.length) return <Card><Empty>No vendors yet. Add one to start checking invoices.</Empty></Card>;
  return (
    <Card>
      <Table
        caption="Vendors"
        rows={data.vendors}
        rowKey={(v) => v.id}
        columns={[
          { head: "Vendor", cell: (v) => <Link href={`/records/vendors/${v.id}`} className={`font-medium ${linkLook}`}>{v.name}</Link> },
          { head: "GSTIN", cell: (v) => v.gstin },
          { head: "Email on file", cell: (v) => v.email },
          { head: "Orders", right: true, cell: (v) => data.orders.filter((o) => o.vendorId === v.id).length },
          { head: "Status", cell: (v) => <VendorStatus status={v.status} /> },
        ]}
      />
    </Card>
  );
}

function Orders({ data }: { data: Records }) {
  if (!data.orders.length) return <Card><Empty>No purchase orders yet. Without one, every invoice is held.</Empty></Card>;
  return (
    <Card>
      <Table
        caption="Purchase orders, amounts before GST"
        rows={data.orders}
        rowKey={(o) => o.number}
        columns={[
          {
            head: "Order",
            cell: (o) => (
              <>
                <Link href={`/records/orders/${encodeURIComponent(o.number)}`} className={`font-medium ${linkLook}`}>
                  {o.number}
                </Link>{" "}
                {o.status === "closed" && <Tag>Closed</Tag>}
                <span className="block text-muted">{o.description}</span>
              </>
            ),
          },
          { head: "Vendor", cell: (o) => data.vendors.find((v) => v.id === o.vendorId)?.name ?? "—" },
          { head: "Ordered", right: true, cell: (o) => money(o.amount) },
          { head: "Billed", right: true, cell: (o) => money(o.billed) },
          { head: "Remaining", right: true, cell: (o) => <span className={o.billed > o.amount ? "font-semibold text-bad" : "font-semibold"}>{money(o.amount - o.billed)}</span> },
          { head: "Delivery", cell: (o) => <DeliveryStatus po={o} /> },
        ]}
      />
    </Card>
  );
}

function Rules({ rules: r }: { rules: Records["rules"] }) {
  const list: [string, string][] = [
    ["Vendor", "The vendor must be on the approved list, and the GSTIN on the invoice must be the one on file."],
    ["Sender", "An emailed invoice must come from the email on file. If it comes from another vendor's address, it is held with a fraud warning and no reply is drafted. Email from an address no vendor has on file is not opened."],
    ["Changed details", `For ${r.recentChangeDays} days after a vendor's email or GSTIN changes, their invoices carry a note saying so.`],
    ["Duplicates", `The same file, or the same invoice number from the same vendor, is rejected. The same vendor and amount within ${r.nearDuplicateDays} days is held, because it may be a genuine instalment.`],
    ["Order balance", `An order may be exceeded by ${r.poTolerancePercent}% or ${money(r.poToleranceMax)}, whichever is smaller. This applies once per order, not once per invoice.`],
    ["Prices", `A unit price may be up to ${r.unitPriceTolerancePercent}% above the agreed one.`],
    ["Delivery", "Everything billed must be recorded as received, counting earlier approved invoices. There is no allowance. Orders marked as a service skip this check."],
    ["No order quoted", `An order is inferred only if it scores ${r.poMinScore} or more out of 100 and leads the next best by ${r.poMinLead}. Otherwise the invoice is held.`],
    ["Approval", "An invoice is approved only when every check passes. Anything uncertain is held for a person."],
  ];
  return (
    <Card>
      <dl className="divide-y divide-line text-sm">
        {list.map(([name, text]) => (
          <div key={name} className="grid gap-1 px-5 py-4 sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="font-semibold">{name}</dt>
            <dd className="max-w-prose">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-5 py-4 text-sm text-muted">These rules are fixed in code and covered by tests. The AI only reads the invoice and never decides.</p>
    </Card>
  );
}

function Reset({ reload }: { reload: () => Promise<void> }) {
  const [state, setState] = useState<"idle" | "asking" | "busy" | "done">("idle");
  const [error, setError] = useState("");
  const attempt = async (work: () => Promise<void>) => {
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset did not work");
      setState("idle");
    }
  };
  const ask = () => attempt(async () => { if (await requirePasscode()) setState("asking"); });
  const reset = () =>
    attempt(async () => {
      setState("busy");
      await api("/api/data", { method: "DELETE" });
      await reload();
      setState("done");
    });
  const confirming = state === "asking" || state === "busy";
  return (
    <section aria-label="Demo data" className="grid gap-3 border-t border-line pt-6 text-sm">
      {error && <Problem>{error}</Problem>}
      {confirming ? (
        <div role="alertdialog" aria-label="Reset demo data?" aria-describedby="reset-text" className="grid gap-4 rounded-xl border border-bad bg-surface p-5">
          <p id="reset-text" className="font-medium">
            This clears all processed invoices and undoes every edit to vendors, POs and receipts. It cannot be undone.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button tone="danger" disabled={state === "busy"} onClick={reset}>
              {state === "busy" ? "Resetting…" : "Clear everything and reset"}
            </Button>
            <Button tone="quiet" autoFocus disabled={state === "busy"} onClick={() => setState("idle")}>
              Keep my data
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p role="status" className={state === "done" ? "font-medium text-ok" : "text-muted"}>
            {state === "done" ? "The demo is back to its starting state." : "This is a demo with made-up companies. You can put everything back to how it started."}
          </p>
          <Button tone="quiet" onClick={ask}>
            Reset demo data
          </Button>
        </div>
      )}
    </section>
  );
}
