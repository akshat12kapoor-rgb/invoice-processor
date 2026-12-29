"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteForm, PasscodeGate, useOpenForm } from "@/components/editor";
import { OrderForm, ReceiptForm } from "@/components/forms";
import { billedOf, DeliveryStatus, History, InvoiceList, receivedOf, useRecords } from "@/components/records";
import { Button, Card, day, Empty, linkLook, Loading, money, PageHeader, Problem, Stale, Table, Tag } from "@/components/ui";

const back = { href: "/records/orders", label: "Purchase orders" };
const n = (q: number) => q.toLocaleString("en-IN", { maximumFractionDigits: 3 });
type Form = { name: "edit" | "delete" | "receive" } | { name: "correct" | "remove"; receipt: string };

export default function OrderPage() {
  const params = useParams<{ number: string }>();
  const number = decodeURIComponent(params.number);
  const router = useRouter();
  const { data, error, reload } = useRecords();
  const form = useOpenForm<Form>(reload);
  const [saved, setSaved] = useState("");
  if (!data) return <Loading error={error} />;

  if (number === "new")
    return (
      <div className="grid grid-cols-1 gap-6">
        <PageHeader title="Add a purchase order" back={back} />
        <PasscodeGate reload={reload}>
          <OrderForm vendors={data.vendors} onSaved={(o) => router.push(`/records/orders/${encodeURIComponent(o)}`)} onCancel={() => router.push("/records/orders")} />
        </PasscodeGate>
      </div>
    );

  const po = data.orders.find((o) => o.number === number);
  if (!po)
    return (
      <div className="grid grid-cols-1 gap-6">
        <PageHeader title="Purchase order not found" about="It may have been deleted, or the demo may have been reset." back={back} />
      </div>
    );
  const vendor = data.vendors.find((v) => v.id === po.vendorId);
  const invoices = data.invoices.filter((i) => i.poNumber === number);
  const inUse = invoices.length > 0 || po.receipts.length > 0;
  const unknown = po.billedLines.some((l) => l.lineId === null || l.quantity === null);
  const open = (f: Form) => {
    setSaved("");
    void form.show(f);
  };
  const done = (message: string) => async () => {
    await reload();
    form.close();
    setSaved(message);
  };

  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader
        title={po.number}
        back={back}
        about={
          <>
            {po.description}, from {vendor ? <Link href={`/records/vendors/${vendor.id}`} className={linkLook}>{vendor.name}</Link> : "an unknown vendor"}
          </>
        }
      >
        {!form.open && (
          <>
            <Button onClick={() => open({ name: "edit" })}>Edit order</Button>
            {!inUse && <Button tone="danger" onClick={() => open({ name: "delete" })}>Delete</Button>}
          </>
        )}
      </PageHeader>
      <Stale error={error} />
      {form.error && <Problem>{form.error}</Problem>}
      {saved && <p role="status" className="rounded-lg bg-ok-soft px-4 py-3 text-sm text-ok">{saved} Earlier decisions are unchanged.</p>}
      {form.open?.name === "delete" && (
        <DeleteForm edit={{ kind: "order", id: number, version: po.version }} what={number} onCancel={form.close} onDone={() => router.push("/records/orders")} />
      )}

      {form.open?.name === "edit" ? (
        <OrderForm order={po} vendors={data.vendors} onCancel={form.close} onSaved={done("Order saved.")} />
      ) : (
        <>
          <dl className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
            {[
              ["Ordered", money(po.amount), "before GST"],
              ["Billed", money(po.billed), "on approved invoices"],
              ["Remaining", money(po.amount - po.billed), po.billed > po.amount ? "more was billed than ordered" : "left to bill"],
            ].map(([label, value, note]) => (
              <div key={label} className="bg-surface px-5 py-4">
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
                <dd className="text-sm text-muted">{note}</dd>
              </div>
            ))}
          </dl>
          <Card>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-4">
              <h2 className="mr-auto font-semibold">Items</h2>
              <Tag tone={po.status === "open" ? "ok" : "plain"}>{po.status === "open" ? "Open" : "Closed"}</Tag>
              <DeliveryStatus po={po} />
            </div>
            <Table
              caption={`Items on ${po.number}`}
              rows={po.lines}
              rowKey={(l) => l.id}
              columns={[
                { head: "Item", cell: (l) => <span className="font-medium">{l.description}</span> },
                { head: "Rate", right: true, cell: (l) => money(l.unitPrice) },
                { head: "Ordered", right: true, cell: (l) => n(l.quantity) },
                { head: "Received", right: true, cell: (l) => (po.receiptNeeded ? n(receivedOf(po, l.id)) : "Not needed") },
                { head: "Billed", right: true, cell: (l) => n(billedOf(po, l.id)) },
                { head: "Remaining", right: true, cell: (l) => <span className="font-semibold">{n(Math.round((l.quantity - billedOf(po, l.id)) * 1000) / 1000)}</span> },
              ]}
            />
            {unknown && (
              <p className="border-t border-line bg-warn-soft px-5 py-3 text-sm text-warn">
                An approved invoice billed something that could not be tied to one of these items, so the billed quantities may be too low.
              </p>
            )}
          </Card>
        </>
      )}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="font-semibold">Deliveries</h2>
          {po.receiptNeeded && !form.open && <Button tone="quiet" onClick={() => open({ name: "receive" })}>Record a delivery</Button>}
        </div>
        {form.open?.name === "receive" && (
          <div className="p-5"><ReceiptForm order={po} onCancel={form.close} onSaved={done("Delivery recorded.")} /></div>
        )}
        {po.receipts.length ? (
          <ul className="divide-y divide-line text-sm">
            {po.receipts.map((r) => {
              const f = form.open;
              const mine = f && "receipt" in f && f.receipt === r.id ? f.name : null;
              return (
                <li key={r.id} className="grid gap-4 px-5 py-4">
                  {mine === "correct" ? (
                    <ReceiptForm order={po} receipt={r} onCancel={form.close} onSaved={done("Delivery corrected.")} />
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{r.reference}</p>
                        <p className="text-muted">Received {day(r.receivedOn)}</p>
                      </div>
                      <ul className="min-w-0 flex-1 basis-60">
                        {r.lines.map((l) => (
                          <li key={l.lineId} className="break-words">
                            <span className="font-medium tabular-nums">{n(l.quantity)}</span> {po.lines.find((x) => x.id === l.lineId)?.description ?? "removed item"}
                          </li>
                        ))}
                      </ul>
                      {!form.open && (
                        <div className="flex gap-2">
                          <Button tone="quiet" aria-label={`Correct delivery ${r.reference}`} onClick={() => open({ name: "correct", receipt: r.id })}>Correct</Button>
                          <Button tone="quiet" aria-label={`Delete delivery ${r.reference}`} onClick={() => open({ name: "remove", receipt: r.id })}>Delete</Button>
                        </div>
                      )}
                    </div>
                  )}
                  {mine === "remove" && (
                    <DeleteForm edit={{ kind: "receipt", id: r.id, orderNumber: number, version: r.version }} what={`delivery ${r.reference}`} onCancel={form.close} onDone={done("Delivery deleted.")} />
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          form.open?.name !== "receive" && <Empty>{po.receiptNeeded ? "Nothing received yet. Invoices on this order are held until a delivery is recorded." : "This order is for a service, so no receipt is needed."}</Empty>
        )}
      </Card>

      <Card>
        <h2 className="border-b border-line px-5 py-4 font-semibold">Invoices</h2>
        <InvoiceList rows={invoices} empty="No invoices on this order yet." />
      </Card>
      <Card>
        <h2 className="border-b border-line px-5 py-4 font-semibold">Change history</h2>
        <History changes={data.changes.filter((c) => c.kind !== "vendor" && c.recordId === number)} />
      </Card>
    </div>
  );
}
