import { describe, expect, it } from "vitest";
import {
  checkAmount,
  checkCompleteness,
  checkDuplicate,
  checkReceipt,
  checkVendor,
  compareLines,
  decide,
  findVendor,
  matchPo,
  normaliseRef,
  poTolerance,
  taxableValue,
} from "../lib/rules";
import type { Extracted, Finding, PriorInvoice, PurchaseOrder, Vendor } from "../lib/types";

const vendor: Vendor = {
  id: "v1",
  name: "Sahyadri Packaging Pvt Ltd",
  gstin: "27AAAAS1111A1Z1",
  email: "ap@sahyadri.example",
  status: "approved",
  version: 1,
};
const po: PurchaseOrder = {
  number: "PO-2026-1041",
  vendorId: "v1",
  description: "Packaging",
  amount: 1000,
  billed: 0,
  status: "open",
  lines: [{ id: "l1", description: "Corrugated boxes", quantity: 10, unitPrice: 100 }],
  receiptNeeded: true,
  receipts: [{ id: "d1", receivedOn: "2026-12-10", reference: "DN-1", lines: [{ lineId: "l1", quantity: 10 }], version: 1 }],
  billedLines: [],
  version: 1,
};
const invoice = (over: Partial<Extracted> = {}): Extracted => ({
  vendorName: "Sahyadri Packaging",
  vendorGstin: "27AAAAS1111A1Z1",
  invoiceNumber: "SP-0001",
  invoiceDate: "2026-12-15",
  currency: "INR",
  poReference: "PO-2026-1041",
  lines: [{ description: "Corrugated boxes", quantity: 10, unitPrice: 100, amount: 1000 }],
  taxableAmount: 1000,
  taxAmount: 180,
  taxRatePercent: 18,
  taxIncludedInPrices: false,
  total: 1180,
  ...over,
});
const prior = (over: Partial<PriorInvoice> = {}): PriorInvoice => ({
  runId: "r1",
  fileHash: "old",
  vendorId: "v1",
  invoiceNumber: "SP-0001",
  invoiceDate: "2026-12-15",
  total: 1180,
  ...over,
});

function run(
  e: Extracted,
  opts: { pos?: PurchaseOrder[]; prior?: PriorInvoice[]; sender?: string; vendors?: Vendor[]; hash?: string } = {},
) {
  const v = findVendor(e, opts.vendors ?? [vendor]);
  const taxable = taxableValue(e);
  const match = matchPo(e, taxable, v?.id ?? null, opts.pos ?? [po]);
  const findings = [
    ...checkCompleteness(e),
    ...checkVendor(e, v, opts.sender ?? null),
    ...checkDuplicate(e, v?.id ?? null, opts.hash ?? "new", opts.prior ?? []).findings,
    ...match.findings,
    ...checkAmount(e, taxable, match.po),
    ...checkReceipt(compareLines(e, taxable, match.po), match.po),
  ];
  return { ...decide(findings), codes: findings.filter((f) => f.status !== "pass").map((f) => f.code), findings };
}

describe("decision table", () => {
  it("approves when every check passes", () => {
    const r = run(invoice());
    expect(r.outcome).toBe("approve");
    expect(r.codes).toEqual([]);
  });
  it("rejects the same file", () =>
    expect(run(invoice({ invoiceNumber: "X-9" }), { hash: "old", prior: [prior()] })).toMatchObject({
      outcome: "reject",
      codes: ["duplicate_file"],
    }));
  it("rejects the same number written differently", () =>
    expect(run(invoice({ invoiceNumber: "sp/1" }), { prior: [prior()] })).toMatchObject({
      outcome: "reject",
      codes: ["duplicate_number"],
    }));
  it("does not treat another vendor's number as a duplicate", () =>
    expect(run(invoice(), { prior: [prior({ vendorId: "v2" })] }).outcome).toBe("approve"));
  it("reviews a possible instalment instead of rejecting it", () =>
    expect(run(invoice({ invoiceNumber: "SP-0002" }), { prior: [prior()] })).toMatchObject({
      outcome: "review",
      codes: ["duplicate_possible"],
    }));
  it("ignores a similar invoice from long ago", () =>
    expect(run(invoice({ invoiceNumber: "SP-0002" }), { prior: [prior({ invoiceDate: "2026-11-15" })] }).outcome).toBe("approve"));
  it("reviews an unknown vendor", () =>
    expect(run(invoice({ vendorName: "Nobody", vendorGstin: "X" })).codes).toContain("vendor_unknown"));
  it("reviews an unapproved vendor", () =>
    expect(run(invoice(), { vendors: [{ ...vendor, status: "pending" }] })).toMatchObject({
      outcome: "review",
      codes: ["vendor_unapproved"],
    }));
  it("flags a GSTIN mismatch as possible fraud", () =>
    expect(run(invoice({ vendorGstin: "29BBBBB2222B1Z2" }))).toMatchObject({
      outcome: "review",
      fraud: true,
      codes: ["gstin_mismatch"],
    }));
  it("flags a sender mismatch as possible fraud", () =>
    expect(run(invoice(), { sender: "Bad <x@evil.example>" })).toMatchObject({
      outcome: "review",
      fraud: true,
      codes: ["sender_mismatch"],
    }));
  it("accepts the vendor's own address", () =>
    expect(run(invoice(), { sender: "Accounts <AP@sahyadri.example>" }).outcome).toBe("approve"));
  it.each([
    ["invoiceNumber", "invoice number"],
    ["invoiceDate", "invoice date"],
    ["total", "total"],
  ] as const)("reviews a missing %s and asks the vendor", (field, words) => {
    const r = run(invoice({ [field]: null }));
    expect(r.outcome).toBe("review");
    expect(r.findings.find((f) => f.code === "missing_fields")?.vendorQuery).toContain(words);
  });
  it("reviews a foreign currency", () => expect(run(invoice({ currency: "USD" })).codes).toEqual(["currency"]));
  it("reviews lines that do not add up", () =>
    expect(run(invoice({ lines: [{ description: "Corrugated boxes", quantity: 9, unitPrice: 100, amount: 900 }] })).codes).toEqual([
      "arithmetic",
    ]));
  it("checks lines even when no subtotal is printed", () =>
    expect(
      run(invoice({ taxableAmount: null, lines: [{ description: "Corrugated boxes", quantity: 9, unitPrice: 100, amount: 900 }] })).codes,
    ).toEqual(["arithmetic"]));
  it("reviews a total that ignores tax", () => expect(run(invoice({ total: 1100 })).codes).toEqual(["arithmetic"]));
  it("reviews an unknown PO", () => expect(run(invoice({ poReference: "PO-9999" })).codes).toEqual(["po_not_found"]));
  it("reviews another vendor's PO", () =>
    expect(run(invoice(), { pos: [{ ...po, vendorId: "v2" }] }).codes).toEqual(["po_wrong_vendor"]));
  it("reviews a closed PO", () => expect(run(invoice(), { pos: [{ ...po, status: "closed" }] }).codes).toEqual(["po_closed"]));
  it("reviews a higher unit price even when the total fits", () => {
    const e = invoice({ lines: [{ description: "Corrugated boxes", quantity: 8, unitPrice: 125, amount: 1000 }] });
    expect(run(e).codes).toEqual(["unit_price"]);
  });
  it("lets a rejection outrank a review", () =>
    expect(run(invoice({ currency: "USD" }), { prior: [prior()] }).outcome).toBe("reject"));
  it("never approves without evidence", () => {
    expect(decide([]).outcome).toBe("review");
    const some: Finding[] = [{ code: "arithmetic", status: "pass", title: "", detail: "" }];
    expect(decide(some).outcome).toBe("review");
  });
});

describe("tolerance", () => {
  const billing = (taxable: number, order: PurchaseOrder) =>
    checkAmount(invoice({ lines: [], taxableAmount: taxable }), taxable, order)[0].code;
  it("uses the smaller of 2% and ₹1,000", () => {
    expect(poTolerance({ ...po, amount: 1000 })).toBe(20);
    expect(poTolerance({ ...po, amount: 500_000 })).toBe(1000);
  });
  it("is exact at the boundary", () => {
    expect(billing(1020, po)).toBe("within_tolerance");
    expect(billing(1020.01, po)).toBe("over_po");
  });
  it("is shared by all invoices on a PO, not granted to each", () => {
    expect(billing(15, { ...po, billed: 1010 })).toBe("over_po");
    expect(billing(5, { ...po, billed: 1010 })).toBe("within_tolerance");
  });
  it("accepts a part-invoice", () => expect(billing(400, { ...po, billed: 500 })).toBe("amount_partial"));
});

describe("tax included in prices", () => {
  const e = invoice({
    lines: [{ description: "Corrugated boxes", quantity: 10, unitPrice: 118, amount: 1180 }],
    taxableAmount: null,
    taxAmount: null,
    taxIncludedInPrices: true,
  });
  it("derives the pre-tax value and compares pre-tax unit prices", () => {
    expect(taxableValue(e)).toBe(1000);
    expect(run(e).outcome).toBe("approve");
  });
  it("goes to review when no rate is given", () => {
    const r = run({ ...e, taxRatePercent: null });
    expect(r.outcome).toBe("review");
    expect(r.codes).toContain("tax_unclear");
  });
});

describe("inferring a PO", () => {
  const e = invoice({ poReference: null });
  const other: PurchaseOrder = {
    ...po,
    number: "PO-2026-1099",
    lines: [{ id: "l1", description: "Printer toner", quantity: 1, unitPrice: 5000 }],
    amount: 5000,
  };
  it("picks a clear winner", () =>
    expect(run(e, { pos: [other, po] }).findings.map((f) => f.code)).toContain("po_inferred"));
  it("refuses to guess between close candidates", () => {
    const r = run(e, { pos: [po, { ...po, number: "PO-2026-1042" }] });
    expect(r).toMatchObject({ outcome: "review", codes: ["po_ambiguous"] });
  });
  it("reviews when nothing fits", () => expect(run(e, { pos: [other] }).codes).toEqual(["po_none"]));
  it("accepts a reference without the PO prefix", () =>
    expect(run(invoice({ poReference: "2026/1041" })).outcome).toBe("approve"));
});

describe("normaliseRef", () => {
  it("ignores case, separators and leading zeros", () =>
    expect(normaliseRef("OFS/2026/0117")).toBe(normaliseRef("ofs-2026-117")));
  it("keeps different numbers apart", () => expect(normaliseRef("1-12")).not.toBe(normaliseRef("11-2")));
});
