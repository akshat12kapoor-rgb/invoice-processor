"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteForm, PasscodeGate, useOpenForm } from "@/components/editor";
import { OrderForm, ReceiptForm } from "@/components/forms";
import { billedOf, DeliveryStatus, History, InvoiceList, receivedOf, useRecords } from "@/components/records";
import { Button, Card, CardTitle, day, linkLook, Loading, money, PageHeader, Problem, Saved, None, Stale, Table, Tag, useFadeIn } from "@/components/ui";

const back = { href: "/records/orders", label: "Purchase orders", all: "All purchase orders" };
const n = (q: number) => q.toLocaleString("en-IN", { maximumFractionDigits: 3 });
type Form = { name: "edit" | "delete" | "receive" } | { name: "correct" | "remove"; receipt: string };

export function Order() {
  const params = useParams<{ number: string }>();
  const number = decodeURIComponent(params.number);
  const router = useRouter();
  const { data, error, reload } = useRecords();
  const form = useOpenForm<Form>(reload);
  const [saved, setSaved] = useState("");
  const fade = useFadeIn(data);
  if (!data)
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title={number === "new" ? "Add a purchase order" : number} back={back} />
        <Loading error={error} />
      </div>
    );

  if (number === "new")
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Add a purchase order" back={back} />
        <PasscodeGate reload={reload}>
          <OrderForm vendors={data.vendors} onSaved={(o) => router.push(`/records/orders/${encodeURIComponent(o)}`)} onCancel={() => router.push("/records/orders")} />
        </PasscodeGate>
      </div>
    );

  const po = data.orders.find((o) => o.number === number);
  if (!po)
    return (
      <div className="grid grid-cols-1 gap-4">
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
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        title={po.number}
        name={po.number}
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
      <div className={`grid grid-cols-1 gap-4 ${fade}`}>
        <Stale error={error} />
        {form.error && <Problem>{form.error}</Problem>}
        {saved && <Saved key={saved}>{saved} Earlier decisions are unchanged.</Saved>}
        {form.open?.name === "delete" && (
          <DeleteForm edit={{ kind: "order", id: number, version: po.version }} what={number} onCancel={form.close} onDone={() => router.push("/records/orders")} />
        )}

        {form.open?.name === "edit" ? (
          <OrderForm order={po} vendors={data.vendors} onCancel={form.close} onSaved={done("Order saved.")} />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3">
              {[
                ["Ordered", money(po.amount), "before GST"],
                ["Billed", money(po.billed), "on approved invoices"],
                ["Remaining", money(po.amount - po.billed), po.billed > po.amount ? "more was billed than ordered" : "left to bill"],
              ].map(([label, value, note]) => (
                <div key={label} className="bg-surface px-4 py-2.5 max-sm:last:col-span-2">
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd className="text-xl leading-7 font-semibold tabular-nums">{value}</dd>
                  <dd className="text-muted">{note}</dd>
                </div>
              ))}
            </dl>
            <Card>
              <CardTitle
                aside={
                  <dl className="flex flex-wrap gap-x-5">
                    <div className="flex gap-1.5">
                      <dt className="text-muted">Order</dt>
                      <dd><Tag tone={po.status === "open" ? "ok" : "plain"}>{po.status === "open" ? "Open" : "Closed"}</Tag></dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted">Delivery</dt>
                      <dd><DeliveryStatus po={po} /></dd>
                    </div>
                  </dl>
                }
              >
                Items
              </CardTitle>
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
                <p className="border-t border-line bg-warn-soft px-4 py-2.5 text-warn">
                  An approved invoice billed something that could not be tied to one of these items, so the billed quantities may be too low.
                </p>
              )}
            </Card>
          </>
        )}

        <Card>
          <CardTitle aside={po.receiptNeeded && !form.open && <Button tone="quiet" onClick={() => open({ name: "receive" })}>Record a delivery</Button>}>Deliveries</CardTitle>
          {form.open?.name === "receive" && (
            <div className="p-4"><ReceiptForm order={po} onCancel={form.close} onSaved={done("Delivery recorded.")} /></div>
          )}
          {po.receipts.length ? (
            <ul className="divide-y divide-line">
              {po.receipts.map((r) => {
                const f = form.open;
                const mine = f && "receipt" in f && f.receipt === r.id ? f.name : null;
                return (
                  <li key={r.id} className="grid gap-4 px-4 py-3">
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
            form.open?.name !== "receive" && <None>{po.receiptNeeded ? "Nothing received yet. Invoices on this order are held until a delivery is recorded." : "This order is for a service, so no delivery is needed."}</None>
          )}
        </Card>

        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <Card>
            <CardTitle>Invoices</CardTitle>
            <InvoiceList rows={invoices} empty="No invoices on this order yet." />
          </Card>
          <Card>
            <CardTitle>Change history</CardTitle>
            <History changes={data.changes.filter((c) => c.kind !== "vendor" && c.recordId === number)} />
          </Card>
        </div>
      </div>
    </div>
  );
}
