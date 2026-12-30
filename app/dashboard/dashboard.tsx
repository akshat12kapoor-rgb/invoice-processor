"use client";

import { Count } from "@/components/controls";
import { Icon, type IconName } from "@/components/icons";
import { useAddress } from "@/components/trail";
import { Loading, money, PageHeader, plural, Stale, useFadeIn, useLive, waited } from "@/components/ui";
import { SkippedEmails } from "./emails";
import { active, DAYS, figures, waiting, type Data } from "./figures";
import { Invoices } from "./invoices";
import { Queue } from "./queue";

const TILE = {
  warn: "border-warn-line bg-warn-soft text-warn",
  ok: "border-ok bg-ok-soft text-ok",
  bad: "border-bad bg-bad-soft text-bad",
  plain: "border-line-strong bg-canvas text-ink",
};

export function Dashboard() {
  const { data, error, reload } = useLive<Data>("/api/runs", (d) => (d?.runs.some(active) ? 1000 : 2500));
  const [address, setAddress] = useAddress();
  const fade = useFadeIn(data);
  if (!data)
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Dashboard" name="Dashboard" />
        <Loading error={error} />
      </div>
    );

  const f = figures(data.runs);
  const count = (n: number) => `${n}${f.atLeast ? "+" : ""}`;
  const tiles: { label: string; value: string; note: string; tone: keyof typeof TILE; icon: IconName }[] = [
    { label: "In queue", value: String(f.queue), note: f.queue ? `${money(f.onHold)} on hold` : "Nothing to do", tone: "warn", icon: "warn" },
    { label: "Approved", value: count(f.approved), note: `${count(f.automatic)} automatically`, tone: "ok", icon: "ok" },
    { label: "Rejected", value: count(f.rejected), note: "Through automated guidelines or human review", tone: "bad", icon: "bad" },
    { label: "Processed", value: count(f.processed), note: `in the last ${DAYS} days`, tone: "plain", icon: "process" },
  ];
  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        name="Dashboard"
        title={f.queue ? `${plural(f.queue, "invoice")} ${f.queue === 1 ? "is" : "are"} waiting for you` : "No invoices are waiting for you"}
        about={f.oldest && `The oldest has waited ${waited(f.oldest)}.`}
      />
      <Stale error={error} />
      <div className={`grid grid-cols-1 gap-4 ${fade}`}>
        <section aria-label="Totals">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            {tiles.map((t) => (
              <div key={t.label} className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
                <dt className={`flex items-center gap-1.5 border-t-4 px-4 py-1.5 font-semibold ${TILE[t.tone]}`}>
                  <Icon name={t.icon} />
                  {t.label}
                </dt>
                <dd className="px-4 pt-2.5 text-3xl leading-9 font-semibold tabular-nums">
                  <Count value={t.value} />
                </dd>
                <dd className="px-4 pb-3 text-pretty text-muted">{t.note}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">Approved, Rejected and Processed cover the last {DAYS} days. In queue counts everything still waiting.</p>
        </section>
        <SkippedEmails emails={data.inbound} reload={reload} />
        <Queue rows={data.runs.filter(waiting)} sort={address.get("queue")} setSort={(queue) => setAddress({ queue })} />
        <Invoices rows={data.runs} address={address} setAddress={setAddress} />
      </div>
    </div>
  );
}
