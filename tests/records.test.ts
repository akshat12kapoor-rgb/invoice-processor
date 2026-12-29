import { describe, expect, it } from "vitest";
import { diff, describeVendor, orderRefusal, orderWarnings, parseOrder, parseReceipt, parseVendor, receiptWarnings, vendorWarnings } from "../lib/rules/records";
import type { PurchaseOrder } from "../lib/types";

const vendor = { name: "Kaveri Freight Lines", gstin: "29AAAAK2222B1Z2", email: "billing@kaveri.example", status: "approved" as const };
const po: PurchaseOrder = {
  number: "PO-1041", vendorId: "v1", description: "Boxes", amount: 5000, billed: 3000, status: "open", receiptNeeded: true, version: 1,
  lines: [{ id: "l1", description: "Boxes", quantity: 100, unitPrice: 40 }, { id: "l2", description: "Tape", quantity: 10, unitPrice: 100 }],
  receipts: [{ id: "r1", receivedOn: "2026-12-10", reference: "DN/007", lines: [{ lineId: "l1", quantity: 80 }], version: 1 }],
  billedLines: [{ lineId: "l1", description: "Boxes", quantity: 75 }],
};
const order = (over: object = {}) => ({ number: "PO-9", vendorId: "v1", description: "Boxes", status: "open", receiptNeeded: true, lines: [{ description: "Boxes", quantity: "10", unitPrice: "1,250.50" }], ...over });
const edited = (over: Partial<PurchaseOrder>) => ({ ...po, ...over, amount: (over.lines ?? po.lines).reduce((s, l) => s + l.quantity * l.unitPrice, 0) });

describe("vendor details", () => {
  it("tidies what was typed", () =>
    expect(parseVendor({ name: "  Kaveri   Freight ", gstin: "29aaaak2222b1z2", email: " Billing@Kaveri.example ", status: "approved" }).value).toEqual({ ...vendor, name: "Kaveri Freight" }));
  it.each([
    ["name", { name: "" }],
    ["gstin", { gstin: "29AAAAK2222B1Z" }],
    ["gstin", { gstin: "AAAAAK2222B1Z29" }],
    ["email", { email: "b•••@kaveri.example" }],
    ["email", { email: "a@b.example, c@d.example" }],
    ["email", { email: "nobody" }],
    ["status", { status: "maybe" }],
  ])("refuses a bad %s", (field, over) => expect(Object.keys(parseVendor({ ...vendor, ...over }).errors!)).toEqual([field]));
  it("warns only when the email or GSTIN changes", () => {
    expect(vendorWarnings(vendor, { ...vendor, name: "New name" })).toEqual([]);
    expect(vendorWarnings(vendor, { ...vendor, email: "x@y.example", gstin: "29AAAAK2222B1Z3" }).map((w) => w.code)).toEqual(["email", "gstin"]);
  });
  it("lists only what changed", () =>
    expect(diff(describeVendor(vendor), describeVendor({ ...vendor, status: "pending" }))).toEqual([{ field: "Approval status", old: "Approved", new: "Approval pending" }]));
});

describe("purchase orders", () => {
  it("works out the value and gives each line an id", () => expect(parseOrder(order()).value).toMatchObject({ amount: 12505, lines: [{ id: "l1", quantity: 10, unitPrice: 1250.5 }] }));
  it("keeps ids on existing lines and never reuses one", () => {
    const { value } = parseOrder(order({ lines: [{ id: "l2", description: "Tape", quantity: 1, unitPrice: 1 }, { id: "l9", description: "Glue", quantity: 1, unitPrice: 1 }] }), po.lines);
    expect(value!.lines.map((l) => l.id)).toEqual(["l2", "l3"]);
  });
  it.each([
    ["number", { number: "PO/9" }],
    ["number", { number: "ABC" }],
    ["vendorId", { vendorId: "" }],
    ["lines", { lines: [] }],
    ["lines.0.quantity", { lines: [{ description: "A1", quantity: "0", unitPrice: 1 }] }],
    ["lines.0.quantity", { lines: [{ description: "A1", quantity: "-5", unitPrice: 1 }] }],
    ["lines.0.quantity", { lines: [{ description: "A1", quantity: "1e5", unitPrice: 1 }] }],
    ["lines.0.unitPrice", { lines: [{ description: "A1", quantity: 1, unitPrice: "1.234" }] }],
    ["lines.1.description", { lines: [{ description: "Boxes", quantity: 1, unitPrice: 1 }, { description: "boxes.", quantity: 1, unitPrice: 1 }] }],
  ])("refuses a bad %s", (field, over) => expect(Object.keys(parseOrder(order(over)).errors!)).toEqual([field]));
  it("warns below what is billed, but not exactly at it", () => {
    const at = (quantity: number) => orderWarnings(po, edited({ lines: [{ ...po.lines[0], quantity }, po.lines[1]] })).map((w) => w.code);
    expect(at(80)).toEqual([]); // 3,200 + 1,000, and 80 were received
    expect(at(79)).toEqual(["line_received_l1"]);
    expect(at(74)).toEqual(["line_billed_l1", "line_received_l1"]);
    expect(at(49)).toEqual(["below_billed", "line_billed_l1", "line_received_l1"]); // 2,960 is under 3,000
    expect(orderWarnings(po, edited({ lines: [{ ...po.lines[0], quantity: 80, unitPrice: 25 }, po.lines[1]] }))).toEqual([]); // exactly 3,000
  });
  it("warns when receipts are turned off or a used item is renamed", () => {
    expect(orderWarnings(po, edited({ receiptNeeded: false })).map((w) => w.code)).toEqual(["receipts_off"]);
    expect(orderWarnings(po, edited({ lines: [{ ...po.lines[0], description: "Laptops" }, po.lines[1]] })).map((w) => w.code)).toEqual(["line_renamed_l1"]);
  });
  it("refuses to move a billed order or drop a used item", () => {
    expect(orderRefusal(po, edited({ vendorId: "v2" }), true)).toContain("another vendor");
    expect(orderRefusal(po, edited({ vendorId: "v2" }), false)).toBeNull();
    expect(orderRefusal(po, edited({ lines: [po.lines[1]] }), true)).toContain("cannot be removed");
    expect(orderRefusal(po, edited({ lines: [po.lines[0]] }), true)).toBeNull();
  });
});

describe("deliveries", () => {
  const today = "2026-12-30";
  const receipt = (over: object = {}) => ({ receivedOn: today, reference: "DN-8", quantities: { l1: "20", l2: "" }, ...over });
  it("accepts today and ignores empty quantities", () => expect(parseReceipt(receipt(), po, today).value).toMatchObject({ lines: [{ lineId: "l1", quantity: 20 }] }));
  it.each([
    ["receivedOn", { receivedOn: "2026-12-31" }],
    ["receivedOn", { receivedOn: "2026-02-30" }],
    ["reference", { reference: "" }],
    ["reference", { reference: "dn-7" }], // DN/007 written differently
    ["quantities", { quantities: {} }],
    ["quantities", { quantities: { l1: "0" } }],
    ["quantities.l1", { quantities: { l1: "lots" } }],
  ])("refuses a bad %s", (field, over) => expect(Object.keys(parseReceipt(receipt(over), po, today).errors!)).toEqual([field]));
  it("lets a delivery keep its own number when edited", () => expect(parseReceipt(receipt({ reference: "DN/007" }), po, today, "r1").errors).toBeUndefined());
  it("warns when more is received than ordered", () => {
    const of = (quantity: number) => receiptWarnings(po, { receivedOn: today, reference: "x", lines: [{ lineId: "l1", quantity }] }).map((w) => w.code);
    expect(of(20)).toEqual([]);
    expect(of(21)).toEqual(["over_ordered_l1"]);
  });
  it("warns when a delivery falls below what is billed", () => {
    const of = (quantity: number) => receiptWarnings(po, { receivedOn: today, reference: "x", lines: [{ lineId: "l1", quantity }] }, "r1").map((w) => w.code);
    expect(of(75)).toEqual([]);
    expect(of(74)).toEqual(["below_billed_l1"]);
    expect(receiptWarnings(po, null, "r1")).toHaveLength(1);
  });
});
