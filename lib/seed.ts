import { lockDecisions, SCHEMA, transaction } from "./db";
import { removePdf } from "./storage";
import type { Extracted, PoLine, Vendor } from "./types";

// All companies, GSTINs and orders are made up.

export const vendors = (): Vendor[] => [
  // The address you email from during the demo plays this vendor.
  { id: "sahyadri", name: "Sahyadri Packaging Pvt Ltd", gstin: "27AAAAS1111A1Z1", email: process.env.DEMO_VENDOR_EMAIL || "accounts@sahyadri-packaging.example", status: "approved" },
  { id: "kaveri", name: "Kaveri Freight Lines", gstin: "29AAAAK2222B1Z2", email: "billing@kaveri-freight.example", status: "approved" },
  { id: "nimbus", name: "Nimbus Hosting Services", gstin: "36AAAAN3333C1Z3", email: "finance@nimbus-hosting.example", status: "approved" },
  { id: "deccan", name: "Deccan Print Works", gstin: "27AAAAD4444D1Z4", email: "accounts@deccan-print.example", status: "approved" },
  { id: "orbit", name: "Orbit Facility Services", gstin: "24AAAAO5555E1Z5", email: "ar@orbit-facility.example", status: "approved" },
  { id: "trishul", name: "Trishul Office Traders", gstin: "07AAAAT6666F1Z6", email: "sales@trishul-office.example", status: "pending" },
];

const line = (description: string, quantity: number, unitPrice: number): PoLine => ({ description, quantity, unitPrice });

export const purchaseOrders = [
  { number: "PO-2026-1041", vendor: "sahyadri", description: "Packaging material, December", lines: [line("Corrugated boxes 5-ply", 1200, 45), line("Printed BOPP tape rolls", 300, 100)] },
  { number: "PO-2026-1038", vendor: "kaveri", description: "Mumbai to Pune freight, 20 trips", lines: [line("Mumbai to Pune freight trip", 20, 12500)] },
  { number: "PO-2026-1052", vendor: "nimbus", description: "Cloud hosting Q4, production", lines: [line("Cloud hosting production, monthly", 3, 20000)] },
  { number: "PO-2026-1057", vendor: "nimbus", description: "Cloud hosting Q4, staging", lines: [line("Cloud hosting staging, monthly", 3, 20000)] },
  { number: "PO-2026-1049", vendor: "deccan", description: "Festive campaign print", lines: [line("Product brochures A4 colour", 5000, 8), line("Store posters A2", 750, 40)] },
  { number: "PO-2026-1035", vendor: "orbit", description: "Office housekeeping, Oct to Dec", lines: [line("Housekeeping services, monthly", 3, 45000)] },
  { number: "PO-2026-1060", vendor: "trishul", description: "Office stationery", lines: [line("Stationery kit", 100, 250)] },
].map((p) => ({ ...p, amount: p.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) }));

/** Invoices approved before the demo starts. Edge cases 1 and 2 depend on them. */
const history = [
  { vendor: "kaveri", po: "PO-2026-1038", number: "KFL-2611-031", date: "2026-11-14", item: "Mumbai to Pune freight trip", qty: 8, price: 12500, rate: 5 },
  { vendor: "kaveri", po: "PO-2026-1038", number: "KFL-2612-009", date: "2026-12-05", item: "Mumbai to Pune freight trip", qty: 7, price: 12500, rate: 5 },
  { vendor: "orbit", po: "PO-2026-1035", number: "OFS/2026/0117", date: "2026-12-01", item: "Housekeeping services, November", qty: 1, price: 45000, rate: 18 },
];

/** Puts the demo back to its starting state: clears every run and reloads vendors, POs and history. */
export async function resetData() {
  const keys = await transaction(async (c) => {
    await c.query(SCHEMA);
    await lockDecisions(c);
    const old = await c.query("select storage_key from runs where storage_key is not null");
    await c.query("truncate run_events, runs, inbound_log, pos, vendors");
    const list = vendors();
    for (const v of list)
      await c.query("insert into vendors (id, name, gstin, email, status) values ($1,$2,$3,$4,$5)", [v.id, v.name, v.gstin, v.email, v.status]);
    for (const p of purchaseOrders)
      await c.query("insert into pos (number, vendor_id, description, amount, status, lines) values ($1,$2,$3,$4,'open',$5)", [
        p.number, p.vendor, p.description, p.amount, JSON.stringify(p.lines),
      ]);
    for (const h of history) {
      const vendor = list.find((v) => v.id === h.vendor)!;
      const taxable = h.qty * h.price;
      const taxAmount = (taxable * h.rate) / 100;
      const extracted: Extracted = {
        vendorName: vendor.name, vendorGstin: vendor.gstin, invoiceNumber: h.number, invoiceDate: h.date, currency: "INR", poReference: h.po,
        lines: [{ description: h.item, quantity: h.qty, unitPrice: h.price, amount: taxable }],
        taxableAmount: taxable, taxAmount, taxRatePercent: h.rate, taxIncludedInPrices: false, total: taxable + taxAmount,
      };
      await c.query(
        `insert into runs (source, filename, file_hash, status, outcome, final_status, extracted, findings, explanation, vendor_id, po_number, taxable, created_at, started_at, finished_at)
         values ('seed',$1,$2,'done','approve','approved',$3,'[]','Approved before this demo. Loaded as history.',$4,$5,$6,$7,$7,$7)`,
        [`${h.number.replaceAll("/", "-")}.pdf`, `seed:${h.number}`, JSON.stringify(extracted), h.vendor, h.po, taxable, `${h.date}T06:00:00Z`],
      );
    }
    return old.rows.map((r) => r.storage_key as string);
  });
  await Promise.allSettled(keys.map(removePdf));
}
