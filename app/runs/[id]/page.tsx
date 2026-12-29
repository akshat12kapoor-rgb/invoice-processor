"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, money, post, Problem, Spinner, took, useLive } from "@/components/ui";
import type { EventRow, RunRow } from "@/lib/db";
import { STAGES, type Finding, type PoCandidate, type PurchaseOrder, type Vendor } from "@/lib/types";

type Data = {
  run: RunRow;
  events: EventRow[];
  vendor: Vendor | null;
  pos: PurchaseOrder[];
  original: { id: string; invoiceNumber: string | null } | null;
};
type StageData = { findings?: Finding[]; candidates?: PoCandidate[]; error?: string };

const busy = (d: Data) =>
  d.run.status === "queued" || d.run.status === "running" || (d.run.status === "done" && d.events.some((e) => e.status === "running"));

const MARK = {
  running: { icon: "", tone: "text-info", word: "Running" },
  pass: { icon: "✓", tone: "bg-ok-soft text-ok", word: "Passed" },
  flag: { icon: "!", tone: "bg-warn-soft text-warn", word: "Needs attention" },
  fail: { icon: "✕", tone: "bg-bad-soft text-bad", word: "Failed" },
  skipped: { icon: "–", tone: "bg-canvas text-muted", word: "Skipped" },
  waiting: { icon: "", tone: "border border-line", word: "Waiting" },
};
const FINDING = { pass: "text-ok", note: "text-info", review: "text-warn", reject: "text-bad" };
const FINDING_WORD = { pass: "Passed", note: "Note", review: "To check", reject: "Rejected" };

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLive<Data>(`/api/runs/${id}`, (d) => (!d || busy(d) ? 700 : 4000));
  if (!data) return error ? <Problem>{error}</Problem> : <p className="text-muted">Loading…</p>;
  const { run, events } = data;
  const e = run.extracted;

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{data.vendor?.name ?? e?.vendorName ?? run.filename}</h1>
          <p className="mt-1 text-muted">
            {e?.invoiceNumber ? `Invoice ${e.invoiceNumber}` : run.filename}
            {e?.total != null && `, ${money(e.total)}`}
            {run.source === "email" && `, emailed by ${run.sender}`}
          </p>
        </div>
        <Badge run={run} />
      </div>
      {error && <Problem>{error}</Problem>}

      {run.explanation && <Decision data={data} />}
      {run.status === "failed" && <Retry run={run} reload={reload} />}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="grid min-w-0 gap-6">
          {run.source !== "seed" && <Timeline events={events} total={took(run.started_at, run.finished_at)} />}
          {run.status === "done" && run.final_status === "review" && <Review data={data} reload={reload} />}
          {run.reply && <ReplyCard run={run} reload={reload} />}
        </div>
        <div className="grid min-w-0 gap-6">
          {e && <Fields run={run} />}
          {run.storage_key && (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <h2 className="font-semibold">Original PDF</h2>
                <a href={`/api/runs/${id}/file`} target="_blank" className="text-sm text-info underline underline-offset-2">
                  Open in new tab
                </a>
              </div>
              <iframe src={`/api/runs/${id}/file#toolbar=0&view=FitH`} title="Original invoice" className="h-[42rem] w-full" />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Decision({ data: { run, original } }: { data: Data }) {
  const tone = { approved: "border-ok bg-ok-soft", review: "border-warn bg-warn-soft", rejected: "border-bad bg-bad-soft" }[run.final_status ?? "review"];
  return (
    <section aria-label="Decision" className={`rounded-xl border p-5 ${tone}`}>
      <p className="max-w-prose">{run.explanation}</p>
      {original && (
        <p className="mt-2">
          <Link href={`/runs/${original.id}`} className="font-medium underline underline-offset-2">
            See the earlier invoice {original.invoiceNumber}
          </Link>
        </p>
      )}
      {run.review_note && (
        <p className="mt-3 border-t border-current/20 pt-3">
          <span className="font-semibold">{run.final_status === "approved" ? "Approved by a person" : "Rejected by a person"}:</span> {run.review_note}
        </p>
      )}
    </section>
  );
}

function Timeline({ events, total }: { events: EventRow[]; total: string }) {
  return (
    <Card>
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 className="font-semibold">What happened</h2>
        <span className="text-sm tabular-nums text-muted">{total}</span>
      </div>
      <ol aria-live="polite">
        {STAGES.map((s) => {
          const ev = events.find((x) => x.stage === s.id);
          const mark = MARK[ev?.status ?? "waiting"];
          const d = (ev?.data ?? {}) as StageData;
          const hasDetail = Boolean(d.findings?.length || d.candidates?.length || d.error);
          const row = (
            <span className="flex w-full gap-3">
              <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${mark.tone}`}>
                {ev?.status === "running" ? <Spinner /> : <span aria-hidden>{mark.icon}</span>}
                <span className="sr-only">{mark.word}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-3">
                  <span className={`font-medium ${ev ? "" : "text-muted"}`}>{s.label}</span>
                  {ev?.finished_at && ev.status !== "skipped" && (
                    <span className="text-sm tabular-nums text-muted">{took(ev.started_at, ev.finished_at)}</span>
                  )}
                </span>
                <span className="block text-sm text-muted">{ev?.summary || (ev?.status === "skipped" ? "Skipped" : s.about)}</span>
              </span>
            </span>
          );
          return (
            <li key={s.id} className="border-b border-line last:border-0">
              {hasDetail ? (
                <details open={ev!.status === "flag" || ev!.status === "fail"}>
                  <summary className="flex cursor-pointer list-none px-5 py-3 hover:bg-canvas">{row}</summary>
                  <div className="grid gap-3 px-5 pb-4 pl-14 text-sm">
                    {d.findings?.map((f, i) => (
                      <p key={i}>
                        <span className={`font-semibold ${FINDING[f.status]}`}>
                          {FINDING_WORD[f.status]}: {f.title}.
                        </span>{" "}
                        {f.detail}
                      </p>
                    ))}
                    {d.candidates && d.candidates.length > 1 && (
                      <div>
                        <p className="font-semibold">Orders considered</p>
                        <ul className="mt-1 grid gap-1">
                          {d.candidates.map((c) => (
                            <li key={c.number}>
                              {c.number}, {c.description}: {c.score}/100 ({c.reasons.join(", ")})
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {d.error && <p className="break-words text-bad">{d.error}</p>}
                  </div>
                </details>
              ) : (
                <div className="px-5 py-3">{row}</div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function Fields({ run }: { run: RunRow }) {
  const e = run.extracted!;
  const rows: [string, string | null][] = [
    ["Vendor", e.vendorName],
    ["GSTIN", e.vendorGstin],
    ["Invoice number", e.invoiceNumber],
    ["Invoice date", e.invoiceDate],
    ["PO quoted", e.poReference],
    ["Before tax", e.taxableAmount === null ? null : money(e.taxableAmount)],
    ["Tax", e.taxAmount === null ? null : `${money(e.taxAmount)}${e.taxRatePercent === null ? "" : ` (${e.taxRatePercent}%)`}`],
    ["Total", e.total === null ? null : money(e.total)],
  ];
  return (
    <Card>
      <h2 className="border-b border-line px-5 py-4 font-semibold">{run.source === "seed" ? "Invoice details" : "What the AI read"}</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted">{k}</dt>
            <dd className={`break-words ${v === null ? "text-warn" : "font-medium"}`}>{v ?? "Not found"}</dd>
          </div>
        ))}
      </dl>
      {e.lines.length > 0 && (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                {["Item", "Qty", "Rate", "Amount"].map((h, i) => (
                  <th key={h} className={`px-5 py-2 font-medium ${i ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-5 py-2">{l.description}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{l.quantity ?? "—"}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{money(l.unitPrice)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Runs an action, showing progress and any error next to its buttons. */
function useAction(id: string, reload: () => Promise<void>) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const run = async (body: object) => {
    setWorking(true);
    setError("");
    try {
      await post(`/api/runs/${id}`, body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
    }
    await reload();
    setWorking(false);
  };
  return { run, working, error };
}

function Retry({ run, reload }: { run: RunRow; reload: () => Promise<void> }) {
  const action = useAction(run.id, reload);
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
      <p className="min-w-0 flex-1 basis-72 break-words text-sm">{run.error}</p>
      <Button disabled={action.working} onClick={() => action.run({ action: "retry" })}>
        Retry
      </Button>
      {action.error && <Problem>{action.error}</Problem>}
    </Card>
  );
}

function Review({ data: { run, pos }, reload }: { data: Data; reload: () => Promise<void> }) {
  const action = useAction(run.id, reload);
  const [note, setNote] = useState("");
  const [po, setPo] = useState(run.po_number ?? "");
  const field = "min-h-10 w-full rounded-lg border border-line bg-surface px-3 py-2 font-normal";
  const decide = (decision: "approve" | "reject") => action.run({ action: "review", decision, note, poNumber: po });
  return (
    <Card className="grid gap-4 p-5">
      <h2 className="font-semibold">Your decision</h2>
      {pos.length > 0 && (
        <label className="grid gap-1 text-sm font-medium">
          Purchase order
          <select value={po} onChange={(ev) => setPo(ev.target.value)} className={field}>
            <option value="">Choose an order</option>
            {pos.map((p) => (
              <option key={p.number} value={p.number}>
                {p.number}: {p.description} ({money(p.amount - p.billed)} left)
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-1 text-sm font-medium">
        Reason, kept on record
        <textarea
          value={note}
          onChange={(ev) => setNote(ev.target.value)}
          rows={2}
          className={field}
          placeholder="For example: extra trip agreed with the site manager"
        />
      </label>
      {action.error && <Problem>{action.error}</Problem>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={action.working || !note.trim() || !po} onClick={() => decide("approve")}>
          Approve
        </Button>
        <Button tone="danger" disabled={action.working || !note.trim()} onClick={() => decide("reject")}>
          Reject
        </Button>
      </div>
    </Card>
  );
}

function ReplyCard({ run, reload }: { run: RunRow; reload: () => Promise<void> }) {
  const action = useAction(run.id, reload);
  const r = run.reply!;
  const redirected = r.deliveredTo && r.deliveredTo !== r.to;
  return (
    <Card className="p-5">
      <h2 className="font-semibold">{r.status === "sent" ? "Reply sent to the vendor" : "Reply to the vendor"}</h2>
      <p className="mt-2 break-words text-sm text-muted">
        To {r.to}
        {redirected && ` (demo: delivered to ${r.deliveredTo} instead)`}
      </p>
      <p className="mt-3 text-sm font-medium">{r.subject}</p>
      <p className="mt-1 whitespace-pre-line text-sm">{r.body}</p>
      {(action.error || r.error) && (
        <div className="mt-4">
          <Problem>{action.error || r.error}</Problem>
        </div>
      )}
      {(r.status === "draft" || r.status === "failed") && (
        <Button className="mt-4" tone="quiet" disabled={action.working} onClick={() => action.run({ action: "send" })}>
          {action.working ? "Sending…" : r.status === "failed" ? "Try sending again" : "Send reply"}
        </Button>
      )}
    </Card>
  );
}
