"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteForm, PasscodeGate, useOpenForm } from "@/components/editor";
import { VendorForm } from "@/components/forms";
import { History, InvoiceList, useRecords, VendorStatus } from "@/components/records";
import { Button, Card, day, Empty, linkLook, Loading, money, PageHeader, Problem, Stale } from "@/components/ui";

const back = { href: "/records/vendors", label: "Vendors" };

export default function VendorPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, reload } = useRecords();
  const form = useOpenForm<"edit" | "delete">(reload);
  const [saved, setSaved] = useState(false);
  if (!data) return <Loading error={error} />;

  if (id === "new")
    return (
      <div className="grid grid-cols-1 gap-6">
        <PageHeader title="Add a vendor" back={back} />
        <PasscodeGate reload={reload}>
          <VendorForm onSaved={(v) => router.push(`/records/vendors/${v}`)} onCancel={() => router.push("/records/vendors")} />
        </PasscodeGate>
      </div>
    );

  const vendor = data.vendors.find((v) => v.id === id);
  if (!vendor)
    return (
      <div className="grid grid-cols-1 gap-6">
        <PageHeader title="Vendor not found" about="It may have been deleted, or the demo may have been reset." back={back} />
      </div>
    );
  const orders = data.orders.filter((o) => o.vendorId === id);
  const invoices = data.invoices.filter((i) => i.vendorId === id);
  const inUse = orders.length > 0 || invoices.length > 0;
  const changed = [vendor.emailChangedAt && `Email changed ${day(vendor.emailChangedAt)}`, vendor.gstinChangedAt && `GSTIN changed ${day(vendor.gstinChangedAt)}`].filter(Boolean);

  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader title={vendor.name} back={back}>
        {!form.open && (
          <>
            <Button onClick={() => { setSaved(false); void form.show("edit"); }}>Edit vendor</Button>
            {!inUse && <Button tone="danger" onClick={() => form.show("delete")}>Delete</Button>}
          </>
        )}
      </PageHeader>
      <Stale error={error} />
      {form.error && <Problem>{form.error}</Problem>}
      {saved && <p role="status" className="rounded-lg bg-ok-soft px-4 py-3 text-sm text-ok">Saved. Invoices processed from now on are checked against the new details. Earlier decisions are unchanged.</p>}

      {form.open === "edit" ? (
        <VendorForm vendor={vendor} onCancel={form.close} onSaved={async () => { await reload(); form.close(); setSaved(true); }} />
      ) : (
        <Card>
          <dl className="grid gap-x-6 gap-y-4 p-5 text-sm sm:grid-cols-3">
            <div className="min-w-0"><dt className="text-muted">Email on file</dt><dd className="break-words font-medium">{vendor.email}</dd></div>
            <div className="min-w-0"><dt className="text-muted">GSTIN</dt><dd className="break-words font-medium">{vendor.gstin}</dd></div>
            <div><dt className="mb-1 text-muted">Status</dt><dd><VendorStatus status={vendor.status} /></dd></div>
          </dl>
          {(changed.length > 0 || inUse) && (
            <p className="border-t border-line px-5 py-3 text-sm text-muted">
              {changed.length > 0 && `${changed.join(". ")}. `}
              {inUse && "Orders or invoices depend on this vendor, so it cannot be deleted."}
            </p>
          )}
        </Card>
      )}
      {form.open === "delete" && (
        <DeleteForm edit={{ kind: "vendor", id, version: vendor.version }} what={vendor.name} onCancel={form.close} onDone={() => router.push("/records/vendors")} />
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Purchase orders</h2>
          {orders.length ? (
            <ul className="divide-y divide-line text-sm">
              {orders.map((o) => (
                <li key={o.number} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <span className="min-w-0">
                    <Link href={`/records/orders/${encodeURIComponent(o.number)}`} className={linkLook}>{o.number}</Link>
                    <span className="block text-muted">{o.description}</span>
                  </span>
                  <span className="tabular-nums">{money(o.amount - o.billed)} remaining</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No orders with this vendor.</Empty>
          )}
        </Card>
        <Card>
          <h2 className="border-b border-line px-5 py-4 font-semibold">Invoices</h2>
          <InvoiceList rows={invoices} empty="No invoices from this vendor yet." />
        </Card>
      </div>
      <Card>
        <h2 className="border-b border-line px-5 py-4 font-semibold">Change history</h2>
        <History changes={data.changes.filter((c) => c.kind === "vendor" && c.recordId === id)} />
      </Card>
    </div>
  );
}
