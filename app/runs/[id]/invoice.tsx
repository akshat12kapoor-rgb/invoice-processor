"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import { Comparison } from "@/components/evidence";
import { Card, day, Empty, isActive, linkLook, Loading, money, PageHeader, Stale, useFadeIn, useLive, useTitle } from "@/components/ui";
import { Checks } from "./checks";
import type { Data } from "./data";
import { Decision } from "./decision";
import { DocumentPanel, type Tab } from "./document";

const back = { href: "/dashboard", label: "Dashboard" };
const busy = (d: Data) => isActive(d.run) || (d.run.status === "done" && d.events.some((e) => e.status === "running"));

export function Invoice() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLive<Data>(`/api/runs/${id}`, (d) => (!d || busy(d) ? 700 : 4000));
  const [tab, setTab] = useState<Tab>("invoice");
  const panel = useRef<HTMLDivElement>(null);

  const run = data?.run;
  const e = run?.extracted;
  // Names and values come from the copy saved with the decision, not from today's records.
  const title = run && (run.records?.vendor?.name ?? e?.vendorName ?? run.filename);
  const tabTitle = title && [title, e?.invoiceNumber].filter(Boolean).join(", ");
  useTitle(tabTitle);
  const fade = useFadeIn(data);

  if (!data || !run)
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Invoice" back={back} />
        {error === "Invoice not found" ? (
          <Card>
            <Empty>
              This invoice is not here. The demo may have been reset since. <Link href="/dashboard" className={linkLook}>See all invoices</Link>
            </Empty>
          </Card>
        ) : (
          <Loading error={error} />
        )}
      </div>
    );

  const later = run.review?.records;
  const differs = later && JSON.stringify([later.po, later.lines]) !== JSON.stringify([run.records?.po, run.records?.lines]);
  const openReply = () => {
    setTab("reply");
    panel.current?.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[data-reply]")?.focus({ preventScroll: true }));
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        title={title}
        name={e?.invoiceNumber ? `invoice ${e.invoiceNumber}` : run.filename}
        back={back}
        facts={[
          ["Invoice", e?.invoiceNumber ?? (isActive(run) ? "Reading…" : "No number read")],
          ...(e?.invoiceDate ? [["Dated", day(e.invoiceDate)] as [string, string]] : []),
          ...(e?.total != null ? [["Total", money(e.total)] as [string, string]] : []),
          ...(run.source === "email" ? [["Emailed by", run.sender] as [string, string | null]] : []),
        ]}
      />
      <Stale error={error} />
      <div className={`grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_42%] ${fade}`}>
        <div className="grid grid-cols-1 gap-4">
          <Decision data={data} reload={reload} openReply={openReply} />
          {run.source !== "seed" && <Checks data={data} />}
          {differs && <Comparison title="What the person approved it against" snapshot={later} taxable={run.taxable} versions={data.versions} />}
          {run.records && <Comparison title={differs ? "What it was first checked against" : "Invoice, order and delivery"} snapshot={run.records} taxable={run.taxable} versions={data.versions} />}
        </div>
        <div ref={panel} className="scroll-my-4 xl:sticky xl:top-4">
          <DocumentPanel run={run} reload={reload} tab={tab} setTab={setTab} />
        </div>
      </div>
    </div>
  );
}
