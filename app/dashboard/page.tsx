"use client";

import Link from "next/link";
import { useState } from "react";
import { inputLook } from "@/components/editor";
import { Badge, Button, Card, Empty, linkLook, Loading, money, PageHeader, Stale, Table, took, useLive, waited, when, type Column, type Sort } from "@/components/ui";

type Row = {
  id: string;
  source: "upload" | "email" | "seed";
  filename: string;
  sender: string | null;
  status: string;
  outcome: string | null;
  final_status: string | null;
  fraud: boolean;
  explanation: string | null;
  po_number: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  reply_status: string | null;
  reply_kind: string | null;
  vendor: string | null;
  invoice_number: string | null;
  total: number | null;
};
type Data = { runs: Row[]; inbound: { sender: string; subject: string | null; note: string; created_at: string }[] };

const LIMIT = 200; // the most the server sends
const active = (r: Row) => r.status === "queued" || r.status === "running";
const waiting = (r: Row) => !active(r) && r.final_status !== "approved" && r.final_status !== "rejected";
const STATUS = {
  all: { label: "Any status", test: () => true },
  review: { label: "Needs review", test: waiting },
  approved: { label: "Approved", test: (r: Row) => r.final_status === "approved" },
  rejected: { label: "Rejected", test: (r: Row) => r.final_status === "rejected" },
  active: { label: "Processing", test: active },
};
const SOURCE = { upload: "Upload", email: "Email", seed: "History" };
const REPLY: Record<string, string> = { draft: "Draft ready", sending: "Sending", sent: "Sent", failed: "Not sent" };
const statusOrder = (r: Row) => (active(r) ? 0 : waiting(r) ? 1 : r.final_status === "approved" ? 2 : 3);
const name = (r: Row) => r.vendor ?? r.filename;

const COLUMNS: Column<Row>[] = [
  {
    head: "Invoice",
    sort: (r) => name(r).toLowerCase(),
    cell: (r) => (
      <>
        <Link href={`/runs/${r.id}`} className={`font-medium ${linkLook}`}>
          {name(r)}
        </Link>
        <span className="block text-muted">{r.invoice_number ?? "No number read yet"}</span>
      </>
    ),
  },
  { head: "Received", sort: (r) => Date.parse(r.created_at), cell: (r) => <span className="whitespace-nowrap">{when(r.created_at)}{r.finished_at && r.source !== "seed" && <span className="block text-muted">took {took(r.started_at, r.finished_at)}</span>}</span> },
  { head: "Source", sort: (r) => SOURCE[r.source], cell: (r) => SOURCE[r.source] },
  { head: "Order", sort: (r) => r.po_number ?? "", cell: (r) => (r.po_number ? <Link href={`/records/orders/${encodeURIComponent(r.po_number)}`} className={`whitespace-nowrap ${linkLook}`}>{r.po_number}</Link> : "—") },
  { head: "Total", right: true, sort: (r) => r.total ?? -1, cell: (r) => money(r.total) },
  { head: "Status", sort: statusOrder, cell: (r) => <Badge run={r} /> },
  { head: "Reply", cell: (r) => <span className="whitespace-nowrap">{r.reply_status ? REPLY[r.reply_status] : "—"}</span> },
];

export default function DashboardPage() {
  const { data, error } = useLive<Data>("/api/runs", (d) => (d?.runs.some(active) ? 1000 : 2500));
  if (!data) return <Loading error={error} />;

  const live = data.runs.filter((r) => r.source !== "seed");
  const auto = live.filter((r) => r.outcome === "approve").length;
  const decided = live.filter((r) => r.outcome).length;
  const queue = live.filter(waiting);
  const stats = [
    { label: "Waiting for a person", value: queue.length, note: queue.length ? `${money(queue.reduce((s, r) => s + (r.total ?? 0), 0))} on hold` : "nothing to do" },
    { label: "Processed", value: decided, note: "since the last reset" },
    { label: "Approved automatically", value: auto, note: decided ? `${Math.round((auto / decided) * 100)}% needed no one` : "none yet" },
    { label: "Rejected", value: live.filter(STATUS.rejected.test).length, note: "by the rules or a person" },
  ];

  return (
    <div className="grid grid-cols-1 gap-8">
      <PageHeader title="Dashboard" />
      <Stale error={error} />
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-surface p-5">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">{s.value}</dd>
            <dd className="text-sm text-muted">{s.note}</dd>
          </div>
        ))}
      </dl>
      <Queue rows={queue} />
      <Invoices rows={data.runs} />
      {data.inbound.length > 0 && (
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Emails with something skipped</h2>
          <ul className="divide-y divide-line text-sm">
            {data.inbound.map((m) => (
              <li key={m.created_at + m.sender} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-5 py-3">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{m.sender}</span> <span className="text-muted">{m.subject}</span>
                  <span className="block text-muted">{m.note}</span>
                </span>
                <span className="text-muted">{when(m.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** What a person has to deal with, oldest or largest first. */
function Queue({ rows }: { rows: Row[] }) {
  const [by, setBy] = useState<"oldest" | "largest">("oldest");
  const age = (r: Row) => Date.parse(r.created_at);
  const sorted = rows.toSorted((a, b) => (by === "largest" ? (b.total ?? 0) - (a.total ?? 0) || age(a) - age(b) : age(a) - age(b)));
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="font-semibold">Review queue</h2>
        {rows.length > 1 && (
          <div role="group" aria-label="Sort the queue" className="flex gap-1">
            {(["oldest", "largest"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={by === k}
                onClick={() => setBy(k)}
                className={`min-h-10 cursor-pointer rounded-lg px-3 text-sm ${by === k ? "bg-ink font-semibold text-white" : "text-muted hover:text-ink"}`}
              >
                {k === "oldest" ? "Oldest first" : "Largest first"}
              </button>
            ))}
          </div>
        )}
      </div>
      {!rows.length && <Empty>Nothing is waiting for a person.</Empty>}
      <ul className="divide-y divide-line">
        {sorted.map((r) => (
          <li key={r.id}>
            <Link href={`/runs/${r.id}`} className="grid gap-1 px-5 py-4 hover:bg-canvas">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words font-medium">
                  {name(r)} <span className="font-normal text-muted">{r.invoice_number}</span>
                </span>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-sm text-muted">waiting {waited(r.created_at)}</span>
                  <span className="font-semibold tabular-nums">{money(r.total)}</span>
                  <Badge run={r} />
                </span>
              </span>
              <span className="line-clamp-2 max-w-prose text-sm text-muted">
                {r.status === "failed" ? "Processing stopped. Open it to try again." : r.explanation?.replace(/^Held for a person to check(, with a fraud warning)?\. /, "")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Invoices({ rows }: { rows: Row[] }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<keyof typeof STATUS>("all");
  const [source, setSource] = useState("all");
  const [fraud, setFraud] = useState(false);
  const [sort, setSort] = useState<Sort>({ by: "Received", down: true });

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (r: Row) => [r.vendor, r.filename, r.invoice_number, r.po_number, r.sender, r.total, money(r.total)].join(" ").toLowerCase();
  const value = COLUMNS.find((c) => c.head === sort.by)!.sort!;
  const shown = rows
    .filter((r) => STATUS[status].test(r) && (source === "all" || r.source === source) && (!fraud || r.fraud) && words.every((w) => text(r).includes(w)))
    .toSorted((a, b) => {
      const [x, y] = [value(a), value(b)];
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
    });
  const filtered = Boolean(words.length || status !== "all" || source !== "all" || fraud);
  const clear = () => {
    setSearch("");
    setStatus("all");
    setSource("all");
    setFraud(false);
  };
  const toggle = (by: string) => setSort({ by, down: sort.by === by ? !sort.down : by === "Received" || by === "Total" });

  return (
    <Card>
      <h2 className="px-5 pt-4 font-semibold">All invoices</h2>
      <div className="grid gap-3 border-b border-line px-5 py-4 text-sm sm:grid-cols-2 lg:grid-cols-[1fr_11rem_11rem_auto]">
        <input type="search" aria-label="Search invoices" placeholder="Search vendor, invoice, PO or amount" value={search} onChange={(e) => setSearch(e.target.value)} className={inputLook} />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as keyof typeof STATUS)} className={inputLook}>
          {Object.entries(STATUS).map(([k, s]) => (
            <option key={k} value={k}>
              {s.label}
            </option>
          ))}
        </select>
        <select aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)} className={inputLook}>
          <option value="all">Any source</option>
          {Object.entries(SOURCE).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <label className="flex min-h-10 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={fraud} onChange={(e) => setFraud(e.target.checked)} className="size-5 accent-ink" />
          Fraud warnings only
        </label>
        {/* Column headings do the sorting on wide screens; phones show cards, so they get a list instead. */}
        <select
          aria-label="Sort by"
          value={`${sort.by}:${sort.down}`}
          onChange={(e) => {
            const [by, down] = e.target.value.split(":");
            setSort({ by, down: down === "true" });
          }}
          className={`md:hidden ${inputLook}`}
        >
          {COLUMNS.filter((c) => c.sort).flatMap((c) => [true, false].map((down) => (
            <option key={`${c.head}:${down}`} value={`${c.head}:${down}`}>
              {`${c.head}, ${{ Received: ["newest first", "oldest first"], Total: ["largest first", "smallest first"] }[c.head]?.[down ? 0 : 1] ?? (down ? "Z to A" : "A to Z")}`}
            </option>
          )))}
        </select>
      </div>
      <p role="status" className="flex flex-wrap items-center gap-x-3 px-5 pt-3 text-sm text-muted">
        {shown.length} of {rows.length} invoices{rows.length === LIMIT && `, the latest ${LIMIT}`}
      </p>
      {shown.length > 0 ? (
        <Table caption="All invoices" columns={COLUMNS} rows={shown} rowKey={(r) => r.id} sort={sort} onSort={toggle} />
      ) : (
        <Empty>
          <p>{filtered ? "No invoices match these filters." : "No invoices yet. Process one to see it here."}</p>
          {filtered && (
            <Button tone="quiet" className="mt-4" onClick={clear}>
              Clear filters
            </Button>
          )}
        </Empty>
      )}
    </Card>
  );
}
