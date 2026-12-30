"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Glide } from "@/components/controls";
import { DeliveryStatus, History, useRecords, VendorStatus, type Records as Data } from "@/components/records";
import { api, Button, Card, Empty, linkLook, Loading, money, PageHeader, Problem, requirePasscode, Stale, Table, Tag, useFadeIn } from "@/components/ui";
import { TABS } from "./tabs";

const addLook = "inline-flex min-h-10 items-center rounded bg-info px-4 font-semibold text-white transition-colors hover:bg-nav";

export function Records() {
  const { tab } = useParams<{ tab: string }>();
  const { data, error, reload } = useRecords();
  const fade = useFadeIn(data);
  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader title="Records" name={TABS.find((t) => t.id === tab)?.label} about="What every invoice is checked against. Open a record to see or change it.">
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
      <nav aria-label="Records" className="relative flex flex-wrap gap-x-1 border-b border-line">
        <Glide id="records" on={tab} className="border-b-2 border-info" />
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/records/${t.id}`}
            aria-current={t.id === tab ? "page" : undefined}
            data-on={t.id === tab || undefined}
            className={`-mb-px px-3 py-2.5 transition-colors ${t.id === tab ? "font-semibold text-info" : "text-muted hover:text-ink"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className={`grid grid-cols-1 gap-4 ${fade}`}>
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
        </div>
      )}
    </div>
  );
}

function Vendors({ data }: { data: Data }) {
  if (!data.vendors.length) return <Card><Empty>No vendors yet. Add one to start checking invoices.</Empty></Card>;
  return (
    <Card>
      <Table
        caption="Vendors"
        rows={data.vendors}
        rowKey={(v) => v.id}
        card={(v) => (
          <div className="grid gap-0.5">
            <div className="flex justify-between gap-4">
              <Link href={`/records/vendors/${v.id}`} className={`font-semibold after:absolute after:inset-0 ${linkLook}`}>{v.name}</Link>
              <VendorStatus status={v.status} />
            </div>
            <p className="break-words text-muted">
              {v.email}
              <br />
              GSTIN {v.gstin}
            </p>
          </div>
        )}
        columns={[
          { head: "Vendor", cell: (v) => <Link href={`/records/vendors/${v.id}`} className={`font-semibold ${linkLook}`}>{v.name}</Link> },
          { head: "GSTIN", cell: (v) => v.gstin },
          { head: "Email on file", cell: (v) => v.email },
          { head: "Orders", right: true, cell: (v) => data.orders.filter((o) => o.vendorId === v.id).length },
          { head: "Status", cell: (v) => <VendorStatus status={v.status} /> },
        ]}
      />
    </Card>
  );
}

function Orders({ data }: { data: Data }) {
  if (!data.orders.length) return <Card><Empty>No purchase orders yet. Without one, every invoice is held.</Empty></Card>;
  return (
    <Card>
      <Table
        caption="Purchase orders, amounts before GST"
        rows={data.orders}
        rowKey={(o) => o.number}
        card={(o) => (
          <div className="grid gap-0.5">
            <div className="flex justify-between gap-4">
              <Link href={`/records/orders/${encodeURIComponent(o.number)}`} className={`font-semibold after:absolute after:inset-0 ${linkLook}`}>{o.number}</Link>
              <span className={`tabular-nums ${o.billed > o.amount ? "font-semibold text-bad" : "font-semibold"}`}>{money(o.amount - o.billed)} left</span>
            </div>
            <div className="flex justify-between gap-4 text-muted">
              <span className="min-w-0 break-words">{o.description}</span>
              <span className="shrink-0 tabular-nums">of {money(o.amount)}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-x-4">
              <span className="text-muted">{data.vendors.find((v) => v.id === o.vendorId)?.name}</span>
              <span className="flex gap-3">
                {o.status === "closed" && <Tag>Closed</Tag>}
                {o.receiptNeeded ? <DeliveryStatus po={o} /> : <Tag>No delivery needed</Tag>}
              </span>
            </div>
          </div>
        )}
        columns={[
          {
            head: "Order",
            cell: (o) => (
              <>
                <Link href={`/records/orders/${encodeURIComponent(o.number)}`} className={`font-semibold whitespace-nowrap ${linkLook}`}>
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

function Rules({ rules: r }: { rules: Data["rules"] }) {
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
      <dl className="divide-y divide-line">
        {list.map(([name, text]) => (
          <div key={name} className="grid gap-1 px-4 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="font-semibold">{name}</dt>
            <dd className="max-w-prose">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-3 text-muted">These rules are fixed in code and covered by tests. The AI only reads the invoice and never decides.</p>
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
    <section aria-label="Demo data" className="grid gap-3 border-t border-line pt-4">
      {error && <Problem>{error}</Problem>}
      {confirming ? (
        <div role="alertdialog" aria-label="Reset demo data?" aria-describedby="reset-text" className="grid gap-4 rounded-md border border-bad bg-surface p-4">
          <p id="reset-text" className="font-medium">
            This clears all processed invoices and undoes every edit to vendors, orders and deliveries. It cannot be undone.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button tone="danger" busy={state === "busy"} onClick={reset}>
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
