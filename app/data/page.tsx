"use client";

import { useState } from "react";
import { api, Button, Card, money, Problem, useLive } from "@/components/ui";
import type { RULES } from "@/lib/rules/config";
import type { PurchaseOrder, Vendor } from "@/lib/types";

type Data = { vendors: Omit<Vendor, "email">[]; pos: PurchaseOrder[]; rules: typeof RULES };

export default function DataPage() {
  const { data, error, reload } = useLive<Data>("/api/data", () => 5000);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);

  async function reset() {
    if (!window.confirm("Clear every processed invoice and restore the starting data?")) return;
    setBusy(true);
    setFailed("");
    setMessage("");
    try {
      await api("/api/data", { method: "DELETE" });
      await reload();
      setMessage("The demo is back to its starting state.");
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "Reset did not work");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <Problem>{error}</Problem> : <p className="text-muted">Loading…</p>;
  const name = (id: string) => data.vendors.find((v) => v.id === id)?.name ?? id;
  const r = data.rules;

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Vendors and purchase orders</h1>
          <p className="mt-2 text-muted">What every invoice is checked against. PO amounts exclude GST.</p>
        </div>
        <Button tone="danger" disabled={busy} onClick={reset}>
          {busy ? "Resetting…" : "Reset demo data"}
        </Button>
      </div>
      {failed && <Problem>{failed}</Problem>}
      {message && (
        <p role="status" className="rounded-lg bg-ok-soft px-4 py-3 text-sm text-ok">
          {message}
        </p>
      )}

      <Card>
        <h2 className="border-b border-line px-5 py-4 font-semibold">Purchase orders</h2>
        <ul className="divide-y divide-line">
          {data.pos.map((p) => {
            const share = Math.min(100, (p.billed / p.amount) * 100);
            return (
              <li key={p.number} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_16rem] sm:items-center">
                <div>
                  <p className="font-medium">
                    {p.number} <span className="font-normal text-muted">{name(p.vendorId)}</span>
                  </p>
                  <p className="text-sm text-muted">{p.description}</p>
                </div>
                <div className="text-sm">
                  <div className="flex justify-between tabular-nums">
                    <span>{money(p.amount - p.billed)} left</span>
                    <span className="text-muted">of {money(p.amount)}</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${p.number} billed`}
                    aria-valuenow={Math.round(share)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line"
                  >
                    <div className="h-full bg-ink" style={{ width: `${share}%` }} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Vendors</h2>
          <ul className="divide-y divide-line text-sm">
            {data.vendors.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-4 px-5 py-3">
                <span>
                  <span className="font-medium">{v.name}</span>
                  <span className="block font-mono text-xs text-muted">{v.gstin}</span>
                </span>
                <span className={v.status === "approved" ? "text-ok" : "text-warn"}>{v.status === "approved" ? "Approved" : "Approval pending"}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5 text-sm">
          <h2 className="text-base font-semibold">Rules in force</h2>
          <ul className="mt-3 grid gap-3">
            <li>
              A PO may be exceeded by {r.poTolerancePercent}% or {money(r.poToleranceMax)}, whichever is smaller. This applies once per PO, not once per
              invoice.
            </li>
            <li>A unit price may be up to {r.unitPriceTolerancePercent}% above the agreed price.</li>
            <li>The same file, or the same invoice number from the same vendor, is rejected the second time.</li>
            <li>The same vendor and amount within {r.nearDuplicateDays} days goes to a person, because it may be a genuine instalment.</li>
            <li>
              When no PO is quoted, one is inferred only if it scores {r.poMinScore} or more out of 100 and leads the next best by {r.poMinLead}.
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
