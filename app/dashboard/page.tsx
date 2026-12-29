"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Card, money, Problem, took, useLive, when } from "@/components/ui";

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

const active = (r: Row) => r.status === "queued" || r.status === "running";
const FILTERS = {
  all: { label: "All", test: () => true },
  review: { label: "Needs review", test: (r: Row) => !active(r) && r.final_status !== "approved" && r.final_status !== "rejected" },
  approved: { label: "Approved", test: (r: Row) => r.final_status === "approved" },
  rejected: { label: "Rejected", test: (r: Row) => r.final_status === "rejected" },
};
const REPLY: Record<string, string> = { draft: "Draft ready", sending: "Sending", sent: "Sent", failed: "Not sent" };

export default function DashboardPage() {
  const { data, error } = useLive<Data>("/api/runs", (d) => (d?.runs.some(active) ? 1000 : 2500));
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  if (!data) return error ? <Problem>{error}</Problem> : <p className="text-muted">Loading…</p>;

  const live = data.runs.filter((r) => r.source !== "seed");
  const auto = live.filter((r) => r.outcome === "approve").length;
  const decided = live.filter((r) => r.outcome).length;
  const waiting = live.filter(FILTERS.review.test);
  const held = waiting.reduce((s, r) => s + (r.total ?? 0), 0);
  const shown = data.runs.filter(FILTERS[filter].test);

  const stats = [
    { label: "Processed", value: decided, note: "since the last reset" },
    { label: "Approved automatically", value: auto, note: decided ? `${Math.round((auto / decided) * 100)}% needed no one` : "none yet" },
    { label: "Waiting for a person", value: waiting.length, note: waiting.length ? `${money(held)} on hold` : "nothing to do" },
    { label: "Rejected", value: live.filter(FILTERS.rejected.test).length, note: "by the rules or a person" },
  ];

  return (
    <div className="grid grid-cols-1 gap-8">
      <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
      {error && <Problem>{error}</Problem>}

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-surface p-5">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">{s.value}</dd>
            <dd className="text-sm text-muted">{s.note}</dd>
          </div>
        ))}
      </dl>

      {waiting.length > 0 && (
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Review queue</h2>
          <ul className="divide-y divide-line">
            {waiting.map((r) => (
              <li key={r.id}>
                <Link href={`/runs/${r.id}`} className="grid gap-1 px-5 py-4 hover:bg-canvas">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {r.vendor ?? r.filename} <span className="font-normal text-muted">{r.invoice_number}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="tabular-nums">{money(r.total)}</span>
                      <Badge run={r} />
                    </span>
                  </span>
                  <span className="line-clamp-2 max-w-prose text-sm text-muted">{r.explanation ?? "Processing stopped. Open it to retry."}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="font-semibold">All invoices</h2>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={filter === k}
                onClick={() => setFilter(k)}
                className={`min-h-9 cursor-pointer rounded-lg px-3 text-sm ${filter === k ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
              >
                {FILTERS[k].label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-3xl text-left text-sm">
            <thead className="text-muted">
              <tr>
                {["Invoice", "Source", "PO", "Total", "Status", "Reply", "Time"].map((h) => (
                  <th key={h} className={`px-5 py-3 font-medium ${h === "Total" ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-t border-line">
              {shown.map((r) => (
                <tr key={r.id} className="hover:bg-canvas">
                  <td className="px-5 py-3">
                    <Link href={`/runs/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                      {r.vendor ?? r.filename}
                    </Link>
                    <span className="block text-muted">{r.invoice_number ?? "No number read yet"}</span>
                  </td>
                  <td className="px-5 py-3">{{ upload: "Upload", email: "Email", seed: "History" }[r.source]}</td>
                  <td className="whitespace-nowrap px-5 py-3">{r.po_number ?? "—"}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{money(r.total)}</td>
                  <td className="px-5 py-3">
                    <Badge run={r} />
                  </td>
                  <td className="whitespace-nowrap px-5 py-3">{r.reply_status ? REPLY[r.reply_status] : "—"}</td>
                  <td className="whitespace-nowrap px-5 py-3">
                    {when(r.created_at)}
                    {r.source !== "seed" && <span className="block text-muted">{took(r.started_at, r.finished_at)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <p className="px-5 py-8 text-center text-muted">No invoices here yet.</p>}
        </div>
      </Card>

      {data.inbound.length > 0 && (
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Emails with something skipped</h2>
          <ul className="divide-y divide-line text-sm">
            {data.inbound.map((m) => (
              <li key={m.created_at + m.sender} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-5 py-3">
                <span>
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
