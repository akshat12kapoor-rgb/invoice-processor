import { useEffect, useRef } from "react";
import { Glide } from "@/components/controls";
import { Button, Card, CardTitle, linkLook, money, Problem, Table } from "@/components/ui";
import type { RunRow } from "@/lib/db";
import { useAction, type Reload } from "./data";

export type Tab = "invoice" | "reply";

/** The invoice itself, beside the decision, with the reply to the vendor one tab away. */
export function DocumentPanel({ run, reload, tab, setTab }: { run: RunRow; reload: Reload; tab: Tab; setTab: (t: Tab) => void }) {
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const tabs: [Tab, string][] = [["invoice", "Invoice"], ...(run.reply ? [["reply", run.reply.status === "sent" ? "Reply, sent" : "Reply, not sent"] as [Tab, string]] : [])];
  const shown: Tab = run.reply ? tab : "invoice";
  if (!run.storage_key) return run.extracted && <Card><CardTitle>Invoice details</CardTitle><Fields run={run} /></Card>;

  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: Tab = shown === "invoice" ? "reply" : "invoice";
    setTab(next);
    buttons.current[next]?.focus();
  };
  const file = `/api/runs/${run.id}/file`;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-3 py-1.5">
        {run.reply ? (
          <div role="tablist" aria-label="Invoice and reply" onKeyDown={move} className="relative flex gap-1">
            <Glide id="document" on={`${shown} ${run.reply.status}`} className="rounded bg-info-soft" />
            {tabs.map(([t, label]) => (
              <button
                key={t}
                ref={(el) => {
                  buttons.current[t] = el;
                }}
                id={`tab-${t}`}
                type="button"
                role="tab"
                aria-selected={shown === t}
                data-on={shown === t || undefined}
                aria-controls={`panel-${t}`}
                tabIndex={shown === t ? 0 : -1}
                onClick={() => setTab(t)}
                className={`relative min-h-8 cursor-pointer rounded px-2.5 transition-colors ${shown === t ? "font-semibold text-info" : "font-medium text-muted hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="px-1 py-1.5 font-semibold">Invoice</h2>
        )}
        <a href={file} target="_blank" className={`px-1 py-1 ${linkLook}`}>
          Open PDF<span className="sr-only"> in a new tab</span>
        </a>
      </div>
      <div {...(run.reply ? { id: "panel-invoice", role: "tabpanel", "aria-labelledby": "tab-invoice" } : {})} hidden={shown !== "invoice"}>
        {run.status === "failed" ? (
          <p className="px-4 py-6 text-muted">The automatic process could not finish with this file. Open the PDF to see whether it is damaged.</p>
        ) : (
          <iframe src={`${file}#toolbar=0&navpanes=0&view=FitH`} title="Original invoice" className="block aspect-[1/1.44] max-h-[80dvh] w-full xl:max-h-[calc(100dvh-5.5rem)]" />
        )}
      </div>
      {run.reply && (
        <div id="panel-reply" role="tabpanel" aria-labelledby="tab-reply" hidden={shown !== "reply"}>
          <ReplyText run={run} reload={reload} />
        </div>
      )}
    </Card>
  );
}

function ReplyText({ run, reload }: { run: RunRow; reload: Reload }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const sending = useRef(false);
  const action = useAction(run.id, reload, () => {
    sending.current = true;
  });
  const r = run.reply!;
  // The button that was pressed has gone, so take the person to what replaced it.
  useEffect(() => {
    if (r.status === "sent" && sending.current) heading.current?.focus();
  }, [r.status]);
  const redirected = r.deliveredTo && r.deliveredTo !== r.to;
  return (
    <div className="grid gap-4 p-4">
      <div>
        <h2 ref={heading} data-reply tabIndex={-1} className="font-semibold outline-none">
          {r.status === "sent" ? "Sent to the vendor" : r.status === "sending" ? "Sending to the vendor" : "Drafted for the vendor, not sent yet"}
        </h2>
        <p className="mt-0.5 break-words text-muted">
          To {r.to}
          {redirected && ` (demo: delivered to ${r.deliveredTo} instead)`}
        </p>
      </div>
      <div className="rounded border border-line bg-head p-4">
        <p className="font-semibold break-words">{r.subject}</p>
        <p className="mt-2 max-w-prose break-words whitespace-pre-line">{r.body}</p>
      </div>
      {(action.error || r.error) && <Problem>{action.error || r.error}</Problem>}
      {(r.status === "draft" || r.status === "failed") && (
        <Button className="justify-self-start" busy={action.working} onClick={() => action.run({ action: "send" })}>
          {action.working ? "Sending…" : r.status === "failed" ? "Try sending again" : "Send reply"}
        </Button>
      )}
    </div>
  );
}

/** What was read from the page. */
export function Fields({ run }: { run: RunRow }) {
  const e = run.extracted!;
  const rows: [string, string | null][] = [
    ["Vendor", e.vendorName],
    ["GSTIN", e.vendorGstin],
    ["Invoice number", e.invoiceNumber],
    ["Invoice date", e.invoiceDate],
    ["Order quoted", e.poReference],
    ["Before tax", e.taxableAmount === null ? null : money(e.taxableAmount)],
    ["Tax", e.taxAmount === null ? null : `${money(e.taxAmount)}${e.taxRatePercent === null ? "" : ` (${e.taxRatePercent}%)`}`],
    ["Total", e.total === null ? null : money(e.total)],
  ];
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-4">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className={`break-words ${v === null ? "text-warn" : "font-medium"}`}>{v ?? "Not found"}</dd>
          </div>
        ))}
      </dl>
      {e.lines.length > 0 && (
        <Table
          cards="never"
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
      )}
    </>
  );
}
