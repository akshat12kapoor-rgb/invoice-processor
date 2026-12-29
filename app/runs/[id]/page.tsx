"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/editor";
import { Comparison, EvidenceTable, type Versions } from "@/components/evidence";
import { Badge, Button, Card, linkLook, Loading, money, PageHeader, post, Problem, Spinner, Stale, Table, took, useLive } from "@/components/ui";
import type { EventRow, RunRow } from "@/lib/db";
import { nextStep } from "@/lib/rules/next";
import { STAGES, type Finding, type PoCandidate, type PurchaseOrder } from "@/lib/types";

type Data = {
  run: RunRow;
  events: EventRow[];
  /** This vendor's orders as they are now, for the person deciding. */
  pos: PurchaseOrder[];
  versions: Versions;
  original: { id: string; invoiceNumber: string | null } | null;
};
type StageData = { findings?: Finding[]; candidates?: PoCandidate[]; error?: string };
type Reload = () => Promise<void>;

const active = (run: RunRow) => run.status === "queued" || run.status === "running";
const busy = (d: Data) => active(d.run) || (d.run.status === "done" && d.events.some((e) => e.status === "running"));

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
  if (!data) return <Loading error={error} />;
  const { run, versions } = data;
  const e = run.extracted;
  // Names and values come from the copy saved with the decision, not from today's records.
  const title = run.records?.vendor?.name ?? e?.vendorName ?? run.filename;
  const later = run.review?.records;
  const differs = later && JSON.stringify([later.po, later.lines]) !== JSON.stringify([run.records?.po, run.records?.lines]);

  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader
        title={title}
        back={{ href: "/dashboard", label: "Dashboard" }}
        about={
          <>
            {e?.invoiceNumber ? `Invoice ${e.invoiceNumber}` : run.filename}
            {e?.total != null && `, ${money(e.total)}`}
            {run.source === "email" && `, emailed by ${run.sender}`}
          </>
        }
      >
        <Badge run={run} />
      </PageHeader>
      <Stale error={error} />

      <Decision data={data} reload={reload} />
      {run.source !== "seed" && <Steps data={data} />}
      {run.records && (
        <Card className="overflow-hidden">
          <Comparison title="Invoice, order and delivery side by side" snapshot={run.records} taxable={run.taxable} versions={versions} />
        </Card>
      )}
      {differs && (
        <Card className="overflow-hidden">
          <Comparison title="What the person approved it against" snapshot={later} taxable={run.taxable} versions={versions} />
        </Card>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {run.storage_key && (
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="font-semibold">Original PDF</h2>
              <a href={`/api/runs/${id}/file`} target="_blank" className={`text-sm ${linkLook}`}>
                Open in new tab
              </a>
            </div>
            <iframe src={`/api/runs/${id}/file#toolbar=0&view=FitH`} title="Original invoice" className="h-[28rem] w-full lg:h-[42rem]" />
          </Card>
        )}
        {e && <Fields run={run} />}
      </div>
      {run.reply && <ReplyCard run={run} reload={reload} />}
    </div>
  );
}

const VERDICT = { approved: "Approved", review: "Held for a person to check", rejected: "Rejected" };

/** The answer first: what was decided, why, and what to do about it. */
function Decision({ data, reload }: { data: Data; reload: Reload }) {
  const { run, original } = data;
  if (active(run)) {
    const now = STAGES.find((s) => data.events.some((e) => e.stage === s.id && e.status === "running"));
    return (
      <section aria-label="Decision" className="flex items-center gap-3 rounded-xl border border-info bg-info-soft p-5 text-info">
        <Spinner />
        <p role="status" className="font-semibold">
          {now ? `${now.label}…` : "Starting…"}
        </p>
      </section>
    );
  }
  const status = run.final_status ?? "review";
  const tone = { approved: "border-ok bg-ok-soft", review: "border-warn bg-warn-soft", rejected: "border-bad bg-bad-soft" }[status];
  const problems = run.findings?.filter((f) => f.status === "review" || f.status === "reject") ?? [];
  const vendor = run.records?.vendor?.name ?? null;
  const next = run.review ? null : nextStep(run.findings ?? [], vendor);
  const drafted = run.reply?.status === "draft" || run.reply?.status === "failed";
  const reviewing = run.status === "done" && status === "review";
  return (
    <section aria-label="Decision" className={`overflow-hidden rounded-xl border ${tone}`}>
      <div className={`grid gap-6 p-5 ${reviewing ? "lg:grid-cols-[1fr_22rem]" : ""}`}>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">
            {VERDICT[status]}
            {run.review && " by a person"}
            {run.fraud && status !== "approved" && ", with a fraud warning"}
          </h2>
          {run.review_note && (
            <p className="mt-2 max-w-prose break-words">
              <span className="font-semibold">Their reason:</span> {run.review_note}
            </p>
          )}
          {problems.length ? (
            <>
              {run.review && <p className="mt-4 text-sm font-semibold">It was held because:</p>}
              <ul className="mt-3 grid max-w-prose gap-2">
                {problems.map((f, i) => (
                  <li key={i} className="break-words">
                    <span className="font-semibold">{f.title}.</span> {f.detail}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-3 max-w-prose break-words">{run.explanation?.replace(/^(Approved|Rejected|Held for a person to check)\. /, "")}</p>
          )}
          {original && (
            <p className="mt-3">
              <Link href={`/runs/${original.id}`} className="font-medium underline underline-offset-2">
                See the earlier invoice {original.invoiceNumber}
              </Link>
            </p>
          )}
          {next && (
            <div className="mt-4 max-w-prose rounded-lg bg-surface p-4">
              <h3 className="text-sm font-semibold">What to do next</h3>
              <p className="mt-1">{next}</p>
              {drafted && (
                <a href="#reply" className={`mt-2 inline-block ${linkLook}`}>
                  Read the drafted reply
                </a>
              )}
            </div>
          )}
          {run.status === "failed" && <Retry run={run} reload={reload} />}
        </div>
        {reviewing && <Review data={data} reload={reload} />}
      </div>
    </section>
  );
}

function Steps({ data: { run, events, versions } }: { data: Data }) {
  // Checks that need attention start open. The button opens or closes them all.
  const [all, setAll] = useState<boolean | null>(null);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="font-semibold">
          What was checked <span className="text-sm font-normal tabular-nums text-muted">{took(run.started_at, run.finished_at)}</span>
        </h2>
        <Button tone="quiet" onClick={() => setAll(!all)}>
          {all ? "Hide all evidence" : "Show all evidence"}
        </Button>
      </div>
      <ol>
        {STAGES.map((s) => {
          const ev = events.find((x) => x.stage === s.id);
          // Invoices from before the delivery check existed have no such step.
          if (!ev && !active(run)) return null;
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
                  {ev?.finished_at && ev.status !== "skipped" && <span className="text-sm tabular-nums text-muted">{took(ev.started_at, ev.finished_at)}</span>}
                </span>
                <span className="block text-sm text-muted">{ev?.summary || (ev?.status === "skipped" ? "Skipped" : s.about)}</span>
              </span>
              <span aria-hidden className={`flex size-6 shrink-0 items-center justify-center text-lg leading-none text-muted transition-transform group-open:rotate-90 ${hasDetail ? "" : "invisible"}`}>
                ›
              </span>
            </span>
          );
          return (
            <li key={s.id} className="border-b border-line last:border-0">
              {hasDetail ? (
                <details key={String(all)} className="group" open={all ?? (ev!.status === "flag" || ev!.status === "fail")}>
                  <summary className="flex cursor-pointer list-none px-5 py-3 hover:bg-canvas">{row}</summary>
                  <div className="grid grid-cols-1 gap-3 px-5 pb-5 text-sm sm:pl-14">
                    {d.findings?.map((f, i) => (
                      <p key={i} className="max-w-prose break-words">
                        <span className={`font-semibold ${FINDING[f.status]}`}>
                          {FINDING_WORD[f.status]}: {f.title}.
                        </span>{" "}
                        {f.detail}
                      </p>
                    ))}
                    {d.findings && <EvidenceTable step={s.label} findings={d.findings} used={run.records} versions={versions} />}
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
                <div className="group px-5 py-3">{row}</div>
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
        <div className="border-t border-line">
          <Table
            caption="Items on the invoice"
            rows={e.lines.map((l, i) => ({ ...l, key: String(i) }))}
            rowKey={(l) => l.key}
            columns={[
              { head: "Item", cell: (l) => <span className="font-medium">{l.description}</span> },
              { head: "Quantity", right: true, cell: (l) => l.quantity?.toLocaleString("en-IN") ?? "—" },
              { head: "Rate", right: true, cell: (l) => money(l.unitPrice) },
              { head: "Amount", right: true, cell: (l) => money(l.amount) },
            ]}
          />
        </div>
      )}
    </Card>
  );
}

/** Runs an action, showing progress and any error next to its buttons. */
function useAction(id: string, reload: Reload) {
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

function Retry({ run, reload }: { run: RunRow; reload: Reload }) {
  const action = useAction(run.id, reload);
  return (
    <div className="mt-4 grid justify-items-start gap-3 rounded-lg bg-surface p-4">
      <h3 className="text-sm font-semibold">What to do next</h3>
      <p className="max-w-full break-words">Try it again. If it fails a second time, check the PDF opens properly. The error was: {run.error}</p>
      <Button disabled={action.working} onClick={() => action.run({ action: "retry" })}>
        Try again
      </Button>
      {action.error && <Problem>{action.error}</Problem>}
    </div>
  );
}

function Review({ data: { run, pos }, reload }: { data: Data; reload: Reload }) {
  const action = useAction(run.id, reload);
  const [note, setNote] = useState("");
  const [po, setPo] = useState(run.po_number ?? "");
  const [missing, setMissing] = useState<{ po?: string; note?: string }>({});
  const canApprove = run.vendor_id !== null && run.taxable !== null && pos.length > 0;
  const decide = (decision: "approve" | "reject") => {
    const gaps = {
      ...(decision === "approve" && !po ? { po: "Choose the order this is for" } : {}),
      ...(note.trim() ? {} : { note: "Say why, so others can follow the decision" }),
    };
    setMissing(gaps);
    if (!Object.keys(gaps).length) void action.run({ action: "review", decision, note, poNumber: po });
  };
  return (
    <form aria-label="Your decision" onSubmit={(ev) => ev.preventDefault()} className="grid content-start gap-4 rounded-lg border border-line bg-surface p-4">
      <h3 className="font-semibold">Your decision</h3>
      {canApprove ? (
        <Field label="Purchase order" error={missing.po}>
          {(p) => (
            <select {...p} value={po} onChange={(ev) => setPo(ev.target.value)}>
              <option value="">Choose an order</option>
              {pos.map((o) => (
                <option key={o.number} value={o.number}>
                  {o.number}: {o.description} ({money(o.amount - o.billed)} left)
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <p className="text-sm text-muted">This cannot be approved until its vendor, pre-tax amount and an order with that vendor are known. You can reject it.</p>
      )}
      <Field label="Reason, kept on record" error={missing.note}>
        {(p) => <textarea {...p} value={note} onChange={(ev) => setNote(ev.target.value)} rows={3} placeholder="For example: extra trip agreed with the site manager" />}
      </Field>
      {action.error && <Problem>{action.error}</Problem>}
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button disabled={action.working} onClick={() => decide("approve")}>
            Approve
          </Button>
        )}
        <Button tone="danger" disabled={action.working} onClick={() => decide("reject")}>
          Reject
        </Button>
      </div>
    </form>
  );
}

function ReplyCard({ run, reload }: { run: RunRow; reload: Reload }) {
  const action = useAction(run.id, reload);
  const r = run.reply!;
  const redirected = r.deliveredTo && r.deliveredTo !== r.to;
  return (
    <section id="reply" className="min-w-0 scroll-mt-4 rounded-xl border border-line bg-surface p-5">
      <h2 className="font-semibold">{r.status === "sent" ? "Reply sent to the vendor" : "Reply to the vendor, not sent yet"}</h2>
      <p className="mt-2 break-words text-sm text-muted">
        To {r.to}
        {redirected && ` (demo: delivered to ${r.deliveredTo} instead)`}
      </p>
      <p className="mt-3 text-sm font-medium">{r.subject}</p>
      <p className="mt-1 max-w-prose whitespace-pre-line break-words text-sm">{r.body}</p>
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
    </section>
  );
}
