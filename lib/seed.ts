import { lockDecisions, migrate, transaction } from "./db";
import { removePdf } from "./storage";
import type { VendorInput } from "./rules/records";
import type { BilledLine, Extracted, PoLine } from "./types";

// All companies, GSTINs and orders are made up.

const startingVendors = (): (VendorInput & { id: string })[] => [
  // The address you email from during the demo plays this vendor.
  { id: "sahyadri", name: "Sahyadri Packaging Pvt Ltd", gstin: "27AAAAS1111A1Z1", email: process.env.DEMO_VENDOR_EMAIL || "accounts@sahyadri-packaging.example", status: "approved" },
  { id: "kaveri", name: "Kaveri Freight Lines", gstin: "29AAAAK2222B1Z2", email: "billing@kaveri-freight.example", status: "approved" },
  { id: "nimbus", name: "Nimbus Hosting Services", gstin: "36AAAAN3333C1Z3", email: "finance@nimbus-hosting.example", status: "approved" },
  { id: "deccan", name: "Deccan Print Works", gstin: "27AAAAD4444D1Z4", email: "accounts@deccan-print.example", status: "approved" },
  { id: "orbit", name: "Orbit Facility Services", gstin: "24AAAAO5555E1Z5", email: "ar@orbit-facility.example", status: "approved" },
  { id: "trishul", name: "Trishul Office Traders", gstin: "07AAAAT6666F1Z6", email: "sales@trishul-office.example", status: "pending" },
  // Used to show what a vendor's change of email address does.
  { id: "vindhya", name: "Vindhya Safety Supplies", gstin: "23AAAAV7777G1Z7", email: "accounts@vindhya-safety.example", status: "approved" },
];

const line = (description: string, quantity: number, unitPrice: number) => ({ description, quantity, unitPrice });

/** Services need no goods receipt, so there is nothing to record a delivery against. */
const orders = [
  { number: "PO-2026-1041", vendor: "sahyadri", description: "Packaging material, December", lines: [line("Corrugated boxes 5-ply", 1200, 45), line("Printed BOPP tape rolls", 300, 100)] },
  { number: "PO-2026-1063", vendor: "sahyadri", description: "Gift boxes, New Year", lines: [line("Printed gift boxes, medium", 1000, 32)] },
  { number: "PO-2026-1038", vendor: "kaveri", service: true, description: "Mumbai to Pune freight, 20 trips", lines: [line("Mumbai to Pune freight trip", 20, 12500)] },
  { number: "PO-2026-1052", vendor: "nimbus", service: true, description: "Cloud hosting Q4, production", lines: [line("Cloud hosting production, monthly", 3, 20000)] },
  { number: "PO-2026-1057", vendor: "nimbus", service: true, description: "Cloud hosting Q4, staging", lines: [line("Cloud hosting staging, monthly", 3, 20000)] },
  { number: "PO-2026-1049", vendor: "deccan", description: "Festive campaign print", lines: [line("Product brochures A4 colour", 5000, 8), line("Store posters A2", 750, 40)] },
  { number: "PO-2026-1035", vendor: "orbit", service: true, description: "Office housekeeping, Oct to Dec", lines: [line("Housekeeping services, monthly", 3, 45000)] },
  { number: "PO-2026-1060", vendor: "trishul", description: "Office stationery", lines: [line("Stationery kit", 100, 250)] },
  { number: "PO-2026-1071", vendor: "vindhya", description: "Safety helmets, Pune plant", lines: [line("Safety helmet, ventilated", 150, 420)] },
  { number: "PO-2026-1072", vendor: "vindhya", description: "Work gloves, Pune plant", lines: [line("Nitrile work gloves, pair", 800, 55)] },
].map((p) => ({
  service: false,
  ...p,
  lines: p.lines.map((l, i): PoLine => ({ id: `l${i + 1}`, ...l })),
  amount: p.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
}));

/** Quantities received, in the order of the PO's lines. PO-2026-1063 is still 200 boxes short. */
const receipts = [
  { po: "PO-2026-1041", date: "2026-12-16", reference: "SPL-DC-2204", received: [1200, 300] },
  { po: "PO-2026-1063", date: "2026-12-17", reference: "SPL-DC-2211", received: [500] },
  { po: "PO-2026-1063", date: "2026-12-21", reference: "SPL-DC-2238", received: [300] },
  { po: "PO-2026-1049", date: "2026-12-15", reference: "DPW-DN-911", received: [5000, 500] },
  { po: "PO-2026-1071", date: "2026-12-18", reference: "VSS-CH-340", received: [150] },
  { po: "PO-2026-1072", date: "2026-12-22", reference: "VSS-CH-352", received: [800] },
];

/** Invoices approved before the demo starts. Edge cases 1 and 2 depend on them. */
const history = [
  { vendor: "kaveri", po: "PO-2026-1038", number: "KFL-2611-031", date: "2026-11-14", item: "Mumbai to Pune freight trip", qty: 8, price: 12500, rate: 5 },
  { vendor: "kaveri", po: "PO-2026-1038", number: "KFL-2612-009", date: "2026-12-05", item: "Mumbai to Pune freight trip", qty: 7, price: 12500, rate: 5 },
  { vendor: "orbit", po: "PO-2026-1035", number: "OFS/2026/0117", date: "2026-12-01", item: "Housekeeping services, November", qty: 1, price: 45000, rate: 18 },
];

/** Puts the demo back to its starting state: clears every run, edit and receipt, then reloads the originals. */
export async function resetData() {
  await migrate();
  const keys = await transaction(async (c) => {
    await lockDecisions(c);
    const old = await c.query("select storage_key from runs where storage_key is not null");
    await c.query("truncate run_events, runs, inbound_log, record_changes, receipts, pos, vendors");
    const list = startingVendors();
    for (const v of list)
      await c.query("insert into vendors (id, name, gstin, email, status) values ($1,$2,$3,$4,$5)", [v.id, v.name, v.gstin, v.email, v.status]);
    for (const p of orders)
      await c.query("insert into pos (number, vendor_id, description, amount, status, lines, receipt_needed) values ($1,$2,$3,$4,'open',$5,$6)", [
        p.number, p.vendor, p.description, p.amount, JSON.stringify(p.lines), !p.service,
      ]);
    for (const r of receipts)
      await c.query("insert into receipts (po_number, received_on, reference, lines) values ($1,$2,$3,$4)", [
        r.po, r.date, r.reference, JSON.stringify(r.received.map((quantity, i) => ({ lineId: `l${i + 1}`, quantity }))),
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
      const billed: BilledLine[] = [{ lineId: "l1", description: h.item, quantity: h.qty }];
      await c.query(
        `insert into runs (source, filename, file_hash, status, outcome, final_status, extracted, findings, explanation, vendor_id, po_number, taxable, created_at, started_at, finished_at, billed_lines)
         values ('seed',$1,$2,'done','approve','approved',$3,'[]','Approved before this demo. Loaded as history.',$4,$5,$6,$7,$7,$7,$8)`,
        [`${h.number.replaceAll("/", "-")}.pdf`, `seed:${h.number}`, JSON.stringify(extracted), h.vendor, h.po, taxable, `${h.date}T06:00:00Z`, JSON.stringify(billed)],
      );
    }
    return old.rows.map((r) => r.storage_key as string);
  });
  await Promise.allSettled(keys.map(removePdf));
}
