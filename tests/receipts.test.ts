import { describe, expect, it } from "vitest";
import { checkAmount, checkReceipt, checkVendor, compareLines, decide, matchLine, matchPo, toBilledLines } from "../lib/rules";
import { nextStep } from "../lib/rules/next";
import type { Extracted, InvoiceLine, PoLine, PurchaseOrder, Vendor } from "../lib/types";

const box: PoLine = { id: "l1", description: "Corrugated boxes 5-ply", quantity: 100, unitPrice: 45 };
const thin: PoLine = { id: "l2", description: "Corrugated boxes 3-ply", quantity: 100, unitPrice: 30 };
const delivery = (quantity: number, lineId = "l1", id = `d${quantity}`) => ({ id, receivedOn: "2026-12-10", reference: id, lines: [{ lineId, quantity }], version: 1 });
const order = (over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  number: "PO-1", vendorId: "v1", description: "Boxes", amount: 7500, billed: 0, status: "open", lines: [box, thin],
  receiptNeeded: true, receipts: [delivery(100)], billedLines: [], version: 1, ...over,
});
const item = (quantity: number | null, over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  description: box.description, quantity, unitPrice: 45, amount: quantity === null ? null : quantity * 45, ...over,
});
const invoice = (lines: InvoiceLine[]): Extracted => ({
  vendorName: "Sahyadri", vendorGstin: "27AAAAS1111A1Z1", invoiceNumber: "1", invoiceDate: "2026-12-15", currency: "INR", poReference: "PO-1",
  lines, taxableAmount: 4500, taxAmount: 810, taxRatePercent: 18, taxIncludedInPrices: false, total: 5310,
});
const check = (lines: InvoiceLine[], po = order()) => checkReceipt(compareLines(invoice(lines), 4500, po), po)[0];

describe("delivery check", () => {
  it("passes when exactly what was billed was received", () => expect(check([item(100)]).code).toBe("receipt_ok"));
  it("holds when one more is billed than was received", () => {
    const f = check([item(101)]);
    expect(f).toMatchObject({ code: "receipt_short", status: "review" });
    expect(f.detail).toContain("101 billed in total, but 100 received, so 1 not delivered yet");
    expect(f.vendorQuery).toBeTruthy();
  });
  it("adds up part deliveries", () => {
    const po = order({ receipts: [delivery(60), delivery(40)] });
    expect(check([item(100)], po).code).toBe("receipt_ok");
    expect(check([item(100)], order({ receipts: [delivery(60), delivery(39)] })).code).toBe("receipt_short");
  });
  it("counts what earlier invoices already billed", () => {
    const billedLines = [{ lineId: "l1", description: "x", quantity: 70 }];
    expect(check([item(30)], order({ billedLines })).code).toBe("receipt_ok");
    expect(check([item(31)], order({ billedLines })).code).toBe("receipt_short");
  });
  it("adds up two invoice lines for the same item", () => {
    expect(check([item(50), item(50)]).code).toBe("receipt_ok");
    expect(check([item(50), item(51)]).code).toBe("receipt_short");
  });
  it("handles fractional quantities without rounding noise", () => {
    const po = order({ receipts: [delivery(0.1, "l1", "a"), delivery(0.2, "l1", "b")] });
    expect(check([item(0.3)], po).code).toBe("receipt_ok");
    expect(check([item(0.301)], po).code).toBe("receipt_short");
  });
  it("does not let one item's delivery cover another", () => {
    const line = item(10, { description: thin.description, unitPrice: 30, amount: 300 });
    expect(check([line]).code).toBe("receipt_short");
  });
  it("holds when nothing was received, without blaming the vendor", () => {
    const f = check([item(1)], order({ receipts: [] }));
    expect(f).toMatchObject({ code: "receipt_none", status: "review" });
    expect(f.vendorQuery).toBeUndefined();
  });
  it("passes services", () => expect(check([item(500)], order({ receiptNeeded: false, receipts: [] }))).toMatchObject({ code: "receipt_not_needed", status: "pass" }));
  it.each([
    ["no quantity", [item(null)]],
    ["a zero quantity", [item(0)]],
    ["a negative quantity that would hide an excess", [item(120), item(-20)]],
    ["an item that is not on the order", [item(1, { description: "Laptop stand" })]],
    ["no items at all", []],
  ])("holds when there is %s", (_, lines) => expect(check(lines)).toMatchObject({ code: "receipt_unclear", status: "review" }));
  it("holds when an earlier invoice billed an unknown quantity", () =>
    expect(check([item(1)], order({ billedLines: [{ lineId: null, description: "Misc", quantity: 5 }] })).code).toBe("receipt_history"));
  it("is required for approval", () => {
    const passes = ["missing_fields", "arithmetic", "vendor_approved", "gstin_match", "duplicate", "po_match", "amount_exact"].map((code) => ({ code, status: "pass" as const, title: "", detail: "" }));
    expect(decide(passes)).toMatchObject({ outcome: "review", explanation: expect.stringContaining("delivery") });
    expect(decide([...passes, { code: "receipt_ok", status: "pass", title: "", detail: "" }]).outcome).toBe("approve");
  });
});

describe("matching an item to the order", () => {
  it("tells apart items that differ by one character", () => {
    expect(matchLine("Corrugated boxes, 3 ply", null, [box, thin])).toEqual({ line: thin, sure: true });
    expect(matchLine("Corrugated boxes 5-ply brown", 30, [box, thin]).line).toBe(box);
  });
  it("settles a tie only with an exact price", () => {
    expect(matchLine("Corrugated boxes", 30, [box, thin])).toEqual({ line: thin, sure: true });
    expect(matchLine("Corrugated boxes", 31, [box, thin]).sure).toBe(false);
    expect(matchLine("Corrugated boxes", null, [box, thin]).sure).toBe(false);
  });
  it("does not treat a weak match as proof", () => {
    const m = matchLine("Printed mailer boxes", 45, [{ ...box, description: "Corrugated boxes" }]);
    expect(m.sure).toBe(false);
  });
  it("works out a missing price from the amount, so it cannot hide an overcharge", () => {
    const po = order();
    const e = invoice([item(80, { unitPrice: null, amount: 4500 })]);
    expect(checkAmount(e, 4500, po).map((f) => f.code)).toContain("unit_price");
  });
  it("records unknown quantities as unknown", () => {
    expect(toBilledLines([])).toEqual([expect.objectContaining({ lineId: null, quantity: null })]);
    expect(toBilledLines(compareLines(invoice([item(5, { description: "Laptop stand" })]), 4500, order()))[0].lineId).toBeNull();
    expect(toBilledLines(compareLines(invoice([item(5)]), 4500, order()))[0]).toMatchObject({ lineId: "l1", quantity: 5 });
  });
  it("finds an order quoted without its prefix or zeros", () => {
    const po = order({ number: "PO-2026-0041" });
    expect(matchPo({ ...invoice([item(1)]), poReference: "2026/41" }, 4500, "v1", [po]).po).toBe(po);
  });
});

describe("sender and vendor evidence", () => {
  const kaveri: Vendor = { id: "k", name: "Kaveri", gstin: "27AAAAS1111A1Z1", email: "billing@kaveri.example", status: "approved", version: 1 };
  const other: Vendor = { ...kaveri, id: "o", name: "Orbit", gstin: "24AAAAO5555E1Z5", email: "ar@orbit.example" };
  const e = invoice([]);
  const sender = (from: string) => checkVendor(e, kaveri, from, { vendors: [kaveri, other] }).find((f) => f.code.startsWith("sender"))!;
  it("shows both addresses and names both vendors", () => {
    const f = sender("AR <ar@orbit.example>");
    expect(f.fraud).toBe(true);
    expect(f.detail).toBe("Sent from ar@orbit.example. On file for Kaveri: billing@kaveri.example. Does not match. That address belongs to another vendor, Orbit.");
    expect(f.evidence).toMatchObject([
      { given: "ar@orbit.example", onFile: "billing@kaveri.example", matches: false, link: { kind: "vendor", id: "k" } },
      { onFile: "Orbit", link: { id: "o" } },
    ]);
  });
  it("shows the match when the address is right", () => expect(sender("billing@kaveri.example")).toMatchObject({ status: "pass", evidence: [{ matches: true }] }));
  it("notes a recent change without holding the invoice", () => {
    const now = new Date("2026-12-30T06:00:00Z");
    const codes = (emailChangedAt: string) => checkVendor(e, { ...kaveri, emailChangedAt }, null, { now }).filter((f) => f.code === "vendor_changed");
    expect(codes("2026-12-29T06:00:00Z")).toMatchObject([{ status: "note", title: expect.stringContaining("email on file changed recently") }]);
    expect(codes("2026-11-30T06:00:00Z")).toHaveLength(1); // exactly 30 days
    expect(codes("2026-11-29T06:00:00Z")).toHaveLength(0);
  });
  it("tells the person what to do next", () => {
    expect(nextStep([sender("ar@orbit.example")], "Kaveri")).toContain("Call Kaveri on a number you already have");
    expect(nextStep([sender("billing@kaveri.example")], "Kaveri")).toBeNull();
  });
});
