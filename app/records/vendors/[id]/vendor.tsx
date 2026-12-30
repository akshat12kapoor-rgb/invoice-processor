"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DeleteForm, PasscodeGate, useOpenForm } from "@/components/editor";
import { VendorForm } from "@/components/forms";
import { History, InvoiceList, useRecords, VendorStatus } from "@/components/records";
import { Button, Card, CardTitle, day, linkLook, Loading, money, None, PageHeader, Problem, Saved, Stale, useFadeIn, useTitle } from "@/components/ui";

const back = { href: "/records/vendors", label: "Vendors", all: "All vendors" };

export function Vendor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, reload } = useRecords();
  const form = useOpenForm<"edit" | "delete">(reload);
  const [saved, setSaved] = useState(false);
  const fade = useFadeIn(data);
  const name = data?.vendors.find((v) => v.id === id)?.name;
  useTitle(name);
  if (!data)
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title={id === "new" ? "Add a vendor" : "Vendor"} back={back} />
        <Loading error={error} />
      </div>
    );

  if (id === "new")
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Add a vendor" back={back} />
        <PasscodeGate reload={reload}>
          <VendorForm onSaved={(v) => router.push(`/records/vendors/${v}`)} onCancel={() => router.push("/records/vendors")} />
        </PasscodeGate>
      </div>
    );

  const vendor = data.vendors.find((v) => v.id === id);
  if (!vendor)
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Vendor not found" about="It may have been deleted, or the demo may have been reset." back={back} />
      </div>
    );
  const orders = data.orders.filter((o) => o.vendorId === id);
  const invoices = data.invoices.filter((i) => i.vendorId === id);
  const inUse = orders.length > 0 || invoices.length > 0;
  const changed = [vendor.emailChangedAt && `Email changed ${day(vendor.emailChangedAt)}`, vendor.gstinChangedAt && `GSTIN changed ${day(vendor.gstinChangedAt)}`].filter(Boolean);

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader title={vendor.name} name={vendor.name} back={back}>
        {!form.open && (
          <>
            <Button onClick={() => { setSaved(false); void form.show("edit"); }}>Edit vendor</Button>
            {!inUse && <Button tone="danger" onClick={() => form.show("delete")}>Delete</Button>}
          </>
        )}
      </PageHeader>
      <div className={`grid grid-cols-1 gap-4 ${fade}`}>
        <Stale error={error} />
        {form.error && <Problem>{form.error}</Problem>}
        {saved && <Saved>Saved. Invoices processed from now on are checked against the new details. Earlier decisions are unchanged.</Saved>}

        {form.open === "edit" ? (
          <VendorForm vendor={vendor} onCancel={form.close} onSaved={async () => { await reload(); form.close(); setSaved(true); }} />
        ) : (
          <Card>
            <dl className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-3">
              <div className="min-w-0"><dt className="text-xs text-muted">Email on file</dt><dd className="break-words font-medium">{vendor.email}</dd></div>
              <div className="min-w-0"><dt className="text-xs text-muted">GSTIN</dt><dd className="break-words font-medium">{vendor.gstin}</dd></div>
              <div><dt className="text-xs text-muted">Status</dt><dd><VendorStatus status={vendor.status} /></dd></div>
            </dl>
            {(changed.length > 0 || inUse) && (
              <p className="border-t border-line px-4 py-2.5 text-muted">
                {changed.length > 0 && `${changed.join(". ")}. `}
                {inUse && "Orders or invoices depend on this vendor, so it cannot be deleted."}
              </p>
            )}
          </Card>
        )}
        {form.open === "delete" && (
          <DeleteForm edit={{ kind: "vendor", id, version: vendor.version }} what={vendor.name} onCancel={form.close} onDone={() => router.push("/records/vendors")} />
        )}

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Card>
            <CardTitle>Purchase orders</CardTitle>
            {orders.length ? (
              <ul className="divide-y divide-line">
                {orders.map((o) => (
                  <li key={o.number} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-2.5">
                    <span className="min-w-0">
                      <Link href={`/records/orders/${encodeURIComponent(o.number)}`} className={`whitespace-nowrap ${linkLook}`}>{o.number}</Link>
                      <span className="block text-muted">{o.description}</span>
                    </span>
                    <span className="tabular-nums">{money(o.amount - o.billed)} remaining</span>
                  </li>
                ))}
              </ul>
            ) : (
              <None>No orders with this vendor.</None>
            )}
          </Card>
          <Card>
            <CardTitle>Invoices</CardTitle>
            <InvoiceList rows={invoices} empty="No invoices from this vendor yet." />
          </Card>
        </div>
        <Card>
          <CardTitle>Change history</CardTitle>
          <History changes={data.changes.filter((c) => c.kind === "vendor" && c.recordId === id)} />
        </Card>
      </div>
    </div>
  );
}
