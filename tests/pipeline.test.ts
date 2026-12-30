import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Always the local test database: these tests erase everything they touch.
beforeAll(() => {
  vi.stubEnv("DATABASE_URL", "postgres://postgres:local@127.0.0.1:5433/invoices_test");
  vi.stubEnv("EXTRACTOR", "fixture");
  for (const k of ["VERCEL", "BLOB_READ_WRITE_TOKEN", "RESEND_API_KEY", "DEMO_VENDOR_EMAIL"]) vi.stubEnv(k, "");
});

const cookie = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: cookie.value }), set: (_: string, value: string) => void (cookie.value = value) }) }));

import { POST as postEmail } from "../app/api/emails/[id]/route";
import { GET as getRuns } from "../app/api/runs/route";
import { signIn } from "../lib/auth";
import { getChanges, getPos, getRun, getVendors, lockDecisions, migrate, pool, transaction } from "../lib/db";
import * as extractor from "../lib/extract";
import { createRun, processRun, retryRun, reviewRun } from "../lib/pipeline/run";
import { maskEmails } from "../lib/mask";
import { editRecord, RecordError, type Edit } from "../lib/records";
import { sendReply } from "../lib/reply";
import { resetData } from "../lib/seed";
import type { Extracted } from "../lib/types";

type Expected = { file: string; expect: { outcome: string; code?: string }; extracted: Extracted };
const samples = Object.values(JSON.parse(readFileSync("tests/expected.json", "utf8"))) as Expected[];
const pdf = (file: string) => readFileSync(`public/samples/${file}.pdf`);

async function submit(file: string, extra: Partial<Parameters<typeof createRun>[0]> = {}) {
  const id = await createRun({ bytes: pdf(file), filename: `${file}.pdf`, source: "upload", ...extra });
  await processRun(id!);
  return (await getRun(id!))!;
}
const billed = async (po: string) => (await getPos()).find((p) => p.number === po)!.billed;

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetData();
});

describe("sample invoices", () => {
  it.each(samples)("$file", async ({ file, expect: want }) => {
    const run = await submit(file);
    expect(run.outcome).toBe(want.outcome);
    if (want.code) expect(run.findings!.filter((f) => f.status !== "pass").map((f) => f.code)).toEqual([want.code]);
    const events = await pool().query("select stage, status from run_events where run_id = $1", [run.id]);
    expect(events.rows).toHaveLength(9);
    expect(events.rows.some((r) => r.status === "running")).toBe(false);
  });

  it("links a duplicate to the original", async () => {
    const run = await submit("3-duplicate-rescanned");
    expect((await getRun(run.duplicate_of!))!.extracted!.invoiceNumber).toBe("OFS/2026/0117");
  });
  it("drafts a question about wrong totals", async () => {
    const { reply } = await submit("5-scan-totals-wrong");
    expect(reply).toMatchObject({ kind: "query", status: "draft" });
    expect(reply!.body).toContain("₹60,000");
  });
});

describe("safety", () => {
  it("lets only one of two simultaneous invoices spend the same PO", async () => {
    const e = samples.find((s) => s.file === "1-happy-path")!.extracted;
    let n = 0;
    // Different numbers and dates, so only the PO balance can stop the second one.
    vi.spyOn(extractor, "extract").mockImplementation(async () => {
      n++;
      return { ...e, invoiceNumber: `RACE-${n}`, invoiceDate: n === 1 ? "2026-10-01" : "2026-12-18" };
    });
    const ids = await Promise.all(
      ["1-happy-path", "2-split-po-overrun"].map((f) => createRun({ bytes: pdf(f), filename: f, source: "upload" })),
    );
    await Promise.all(ids.map((id) => processRun(id!)));
    const outcomes = await Promise.all(ids.map(async (id) => (await getRun(id!))!.outcome));
    expect(outcomes.sort()).toEqual(["approve", "review"]);
    expect(await billed("PO-2026-1041")).toBe(84000);
  });

  it("rejects the same upload twice", async () => {
    expect((await submit("1-happy-path")).outcome).toBe("approve");
    expect((await submit("1-happy-path")).outcome).toBe("reject");
  });

  it("never approves when the AI fails, and can retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi.spyOn(extractor, "extract").mockRejectedValue(new Error("AI is down"));
    const run = await submit("1-happy-path");
    expect(run).toMatchObject({ status: "failed", final_status: "review", error: "AI is down" });
    spy.mockRestore();
    expect(await retryRun(run.id)).toBe(true);
    await processRun(run.id);
    expect((await getRun(run.id))!.outcome).toBe("approve");
  });

  it("reads again when numbers clash, and trusts a clean second reading", async () => {
    const good = samples.find((s) => s.file === "1-happy-path")!.extracted;
    const spy = vi.spyOn(extractor, "extract").mockResolvedValueOnce({ ...good, total: 99999 }).mockResolvedValueOnce(good);
    expect((await submit("1-happy-path")).outcome).toBe("approve");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("refuses files that are not PDFs", async () => {
    await expect(createRun({ bytes: Buffer.from("hello"), filename: "a.pdf", source: "upload" })).rejects.toThrow("not a PDF");
  });
});

describe("email", () => {
  const email = { source: "email" as const, emailId: "e1", attachmentId: "a1" };
  it("takes in each attachment once", async () => {
    const input = { bytes: pdf("1-happy-path"), filename: "x.pdf", ...email };
    expect(await createRun(input)).toBeTruthy();
    expect(await createRun(input)).toBeNull();
  });
  it("flags a sender who is not the vendor, and drafts no reply", async () => {
    const run = await submit("2-split-po-overrun", { ...email, sender: "accounts@sahyadri-packaging.example" });
    expect(run).toMatchObject({ outcome: "review", fraud: true, reply: null });
  });
  it("tries to confirm an approval automatically, without undoing it if email fails", async () => {
    const run = await submit("1-happy-path", { ...email, sender: "accounts@sahyadri-packaging.example" });
    expect(run).toMatchObject({ outcome: "approve", reply: { kind: "confirmation", status: "failed" } });
  });
});

describe("human review", () => {
  it("needs a PO to approve, then reduces its balance", async () => {
    const run = await submit("4-no-po-two-matches");
    await expect(reviewRun(run.id, "approve", "ok")).rejects.toThrow("purchase orders");
    await expect(reviewRun(run.id, "approve", "ok", "PO-2026-1041")).rejects.toThrow("purchase orders");
    await reviewRun(run.id, "approve", "Vendor confirmed by phone", "PO-2026-1057");
    expect(await billed("PO-2026-1057")).toBe(60000);
    await expect(reviewRun(run.id, "reject", "again")).rejects.toThrow("not waiting");
  });
  it("needs a note", async () => {
    const run = await submit("2-split-po-overrun");
    await expect(reviewRun(run.id, "reject", " ")).rejects.toThrow("note");
  });
});

const vendorNow = async (id: string) => (await getVendors()).find((v) => v.id === id)!;
const orderNow = async (number: string) => (await getPos()).find((p) => p.number === number)!;
const refused = (edit: Edit) => editRecord(edit).then(() => expect.unreachable("should have been refused"), (e) => e as RecordError);

async function editVendor(id: string, over: object, more: Partial<Edit> = {}) {
  const v = await vendorNow(id);
  return { kind: "vendor", action: "save", id, version: v.version, values: { ...v, ...over }, reason: "Confirmed by phone", ...more } as Edit;
}
async function editOrder(number: string, over: object, more: Partial<Edit> = {}) {
  const p = await orderNow(number);
  return { kind: "order", action: "save", id: number, version: p.version, values: { ...p, ...over }, reason: "Agreed with buyer", ...more } as Edit;
}
const findingCodes = (run: { findings: { code: string; status: string }[] | null }) => run.findings!.filter((f) => f.status !== "pass").map((f) => f.code);

describe("evidence and snapshots", () => {
  it("saves the exact values used, and later edits never change them", async () => {
    const run = await submit("2-split-po-overrun", { source: "email", emailId: "e1", attachmentId: "a1", sender: "accounts@sahyadri-packaging.example" });
    expect(run.records!.vendor).toMatchObject({ name: "Kaveri Freight Lines", email: "billing@kaveri-freight.example" });
    expect(run.records!.po).toMatchObject({ number: "PO-2026-1038", amount: 250000, billed: 187500 });
    expect(run.explanation).toContain("On file for Kaveri Freight Lines: billing@kaveri-freight.example. Does not match. That address belongs to another vendor, Sahyadri Packaging Pvt Ltd.");

    await editRecord(await editVendor("kaveri", { name: "Kaveri Logistics", email: "new@kaveri.example" }, { confirmed: ["email"] }));
    await editRecord(await editOrder("PO-2026-1038", { lines: [{ id: "l1", description: "Mumbai to Pune freight trip", quantity: 40, unitPrice: 12500 }] }));
    const events = await pool().query("select data from run_events where run_id = $1 and stage = 'vendor'", [run.id]);
    const after = (await getRun(run.id))!;
    expect(after).toEqual(run);
    expect(JSON.stringify(events.rows)).toContain("billing@kaveri-freight.example");
    expect(JSON.stringify(events.rows)).not.toContain("new@kaveri.example");
  });

  it("uses an edit that lands while an invoice is being processed, and shows that same result", async () => {
    const id = (await createRun({ bytes: pdf("1-happy-path"), filename: "x.pdf", source: "upload" }))!;
    let work!: Promise<void>;
    await transaction(async (c) => {
      await lockDecisions(c); // the edit has the lock, so the decision has to wait for it
      work = processRun(id);
      await vi.waitFor(async () => {
        const { rows } = await pool().query("select 1 from run_events where run_id = $1 and stage = 'decide'", [id]);
        expect(rows).toHaveLength(1);
      });
      await c.query("update vendors set status = 'pending', version = version + 1 where id = 'sahyadri'");
    });
    await work;
    const run = (await getRun(id))!;
    expect(run).toMatchObject({ outcome: "review", records: { vendor: { status: "pending" } } });
    const { rows } = await pool().query("select status, summary from run_events where run_id = $1 and stage = 'vendor'", [id]);
    expect(rows[0]).toEqual({ status: "flag", summary: "Vendor is not approved yet" });
  });

  it("saves what a person saw when they approve against a chosen order", async () => {
    const run = await submit("4-no-po-two-matches");
    expect(run.records!.po).toBeNull();
    await reviewRun(run.id, "approve", "Buyer confirmed staging", "PO-2026-1057");
    const after = (await getRun(run.id))!;
    expect(after.review).toMatchObject({ decision: "approve", records: { po: { number: "PO-2026-1057", billed: 0 } } });
    expect(after.records).toEqual(run.records);
    expect(after.explanation).toBe(run.explanation);
  });
});

describe("deliveries", () => {
  it("holds a short delivery, then lets the next invoice through once the rest arrives", async () => {
    const held = await submit("6-short-delivery");
    expect(held.explanation).toContain("1,000 billed in total, but 800 received, so 200 not delivered yet");
    await editRecord({ kind: "receipt", action: "save", orderNumber: "PO-2026-1063", values: { receivedOn: "2026-12-24", reference: "SPL-DC-2250", quantities: { l1: 200 } }, reason: "Last part arrived" });
    await reviewRun(held.id, "reject", "Vendor will bill again");
    expect((await submit("6-short-delivery")).outcome).toBe("approve");
  });

  it("lets only one of two simultaneous invoices use the same delivery", async () => {
    // Room for both in money, so only the delivered quantity can stop the second.
    await editRecord(await editOrder("PO-2026-1071", { lines: [{ id: "l1", description: "Safety helmet, ventilated", quantity: 400, unitPrice: 420 }] }));
    const e = samples.find((s) => s.file === "7-email-before-update")!.extracted;
    let n = 0;
    vi.spyOn(extractor, "extract").mockImplementation(async () => {
      n++;
      return { ...e, invoiceNumber: `RACE-${n}`, invoiceDate: n === 1 ? "2026-10-01" : "2026-12-18" };
    });
    const ids = await Promise.all(["1-happy-path", "2-split-po-overrun"].map((f) => createRun({ bytes: pdf(f), filename: f, source: "upload" })));
    await Promise.all(ids.map((id) => processRun(id!)));
    const runs = await Promise.all(ids.map(async (id) => (await getRun(id!))!));
    expect(runs.map((r) => r.outcome).sort()).toEqual(["approve", "review"]);
    expect(findingCodes(runs.find((r) => r.outcome === "review")!)).toEqual(["receipt_short"]);
  });
});

describe("sender demo", () => {
  const mail = (n: number, sender: string) => ({ source: "email" as const, emailId: `m${n}`, attachmentId: "a", sender });
  it("holds the first invoice only for its sender, and approves the second after the update", async () => {
    const first = await submit("7-email-before-update", mail(1, "accounts@sahyadri-packaging.example"));
    expect(first).toMatchObject({ outcome: "review", fraud: true, reply: null });
    expect(findingCodes(first)).toEqual(["sender_mismatch"]);

    await editRecord(await editVendor("vindhya", { email: "second@mailbox.example" }, { confirmed: ["email"] }));
    const second = await submit("8-email-after-update", mail(2, "Vindhya <second@mailbox.example>"));
    expect(second).toMatchObject({ outcome: "approve", fraud: false, reply: { kind: "confirmation", to: "second@mailbox.example" } });
    expect(findingCodes(second)).toEqual(["vendor_changed"]); // pointed out, but does not hold it
    expect((await getRun(first.id))!.final_status).toBe("review");
  });
});

describe("editing records", () => {
  it("needs a reason, a confirmation and the latest version, and keeps a history", async () => {
    const change = { email: "new@kaveri.example" };
    expect((await refused(await editVendor("kaveri", change, { reason: " " }))).extra.fields).toHaveProperty("reason");
    expect((await refused(await editVendor("kaveri", change))).extra.warnings).toMatchObject([{ code: "email" }]);
    expect(await getChanges()).toEqual([]);

    const mine = await editVendor("kaveri", change, { confirmed: ["email"] });
    const theirs = await editVendor("kaveri", { name: "Kaveri Logistics" });
    await editRecord(mine);
    expect((await refused(theirs)).message).toContain("Someone changed this record");
    expect((await vendorNow("kaveri")).name).toBe("Kaveri Freight Lines");
    expect(await getChanges()).toMatchObject([
      { kind: "vendor", recordId: "kaveri", action: "edited", reason: "Confirmed by phone", changes: [{ field: "Email on file", old: "billing@kaveri-freight.example", new: "new@kaveri.example" }] },
    ]);
  });

  it("lets only one of two people saving at once succeed", async () => {
    const edits = [await editVendor("orbit", { name: "Orbit One" }), await editVendor("orbit", { name: "Orbit Two" })];
    const results = await Promise.allSettled(edits.map(editRecord));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await getChanges()).toHaveLength(1);
  });

  it("refuses details that belong to another record", async () => {
    const kaveri = await vendorNow("kaveri");
    expect((await refused(await editVendor("orbit", { email: kaveri.email.toUpperCase() }))).extra.fields!.email).toContain("Kaveri");
    expect((await refused(await editVendor("orbit", { gstin: kaveri.gstin }))).extra.fields!.gstin).toContain("Kaveri");
    const p = await orderNow("PO-2026-1041");
    expect((await refused({ kind: "order", action: "save", values: { ...p, number: "2026-01041" }, reason: "New order" })).extra.fields!.number).toContain("PO-2026-1041");
  });

  it("refuses to delete anything invoices depend on", async () => {
    const remove = async (kind: Edit["kind"], id: string, version: number, orderNumber?: string) => refused({ kind, action: "delete", id, version, orderNumber, reason: "Clean up" });
    expect((await remove("vendor", "kaveri", 1)).status).toBe(409);
    expect((await remove("order", "PO-2026-1038", 1)).message).toContain("Invoices depend on");
    expect((await remove("order", "PO-2026-1041", 1)).message).toContain("Deliveries are recorded");
    expect((await submit("1-happy-path")).outcome).toBe("approve");
    const po = await orderNow("PO-2026-1041");
    expect((await remove("receipt", po.receipts[0].id, 1, po.number)).message).toContain("Approved invoices rely on");
    expect(await getChanges()).toEqual([]);
  });

  it("adds and deletes records nothing depends on", async () => {
    const { id } = await editRecord({ kind: "vendor", action: "save", values: { name: "New Co", gstin: "27AAAAB1234C1Z1", email: "a@new.example", status: "pending" }, reason: "New supplier" });
    const { id: number } = await editRecord({ kind: "order", action: "save", values: { number: "PO-77", vendorId: id, description: "Pens", status: "open", receiptNeeded: true, lines: [{ description: "Pens", quantity: 5, unitPrice: 2 }] }, reason: "New order" });
    expect(await orderNow(number)).toMatchObject({ amount: 10, billed: 0, receipts: [] });
    await editRecord({ kind: "order", action: "delete", id: number, version: 1, reason: "Raised by mistake" });
    await editRecord({ kind: "vendor", action: "delete", id, version: 1, reason: "Raised by mistake" });
    expect((await getChanges()).map((c) => `${c.kind} ${c.action}`)).toEqual(["vendor deleted", "order deleted", "order added", "vendor added"]);
  });

  it("restores the original records on reset", async () => {
    await editRecord(await editVendor("kaveri", { email: "new@kaveri.example" }, { confirmed: ["email"] }));
    await resetData();
    expect((await vendorNow("kaveri")).email).toBe("billing@kaveri-freight.example");
    expect(await getChanges()).toEqual([]);
  });
});

describe("privacy and replies", () => {
  it("masks every address in evidence, history, explanations and replies", async () => {
    const run = await submit("7-email-before-update", { source: "email", emailId: "p1", attachmentId: "a", sender: "accounts@sahyadri-packaging.example" });
    await editRecord(await editVendor("vindhya", { email: "second@mailbox.example" }, { confirmed: ["email"] }));
    const ok = await submit("8-email-after-update", { source: "email", emailId: "p2", attachmentId: "a", sender: "second@mailbox.example" });
    const events = await pool().query("select * from run_events");
    const all = JSON.stringify([await getRun(run.id), ok, events.rows, await getChanges(), await getVendors(), await getPos()]);
    expect(all.match(/[A-Za-z0-9._%+-]{2,}@[a-z]/g)!.length).toBeGreaterThan(10);
    const masked = maskEmails(all);
    expect(masked.match(/[A-Za-z0-9._%+-]{1,}@[a-z]/g)).toBeNull();
    expect(() => JSON.parse(masked)).not.toThrow();
    expect(masked).toContain("s•••@mailbox.example");
  });

  it("never sends a draft to an address that has since been replaced", async () => {
    const run = await submit("5-scan-totals-wrong");
    expect(run.reply!.to).toBe("accounts@deccan-print.example");
    await editRecord(await editVendor("deccan", { email: "billing@deccan-print.example" }, { confirmed: ["email"] }));
    await expect(sendReply(run.id)).rejects.toThrow("now addressed to billing@deccan-print.example");
    expect((await getRun(run.id))!.reply).toMatchObject({ to: "billing@deccan-print.example", status: "draft" });
  });
});

describe("updating an older database", () => {
  it("adds what is missing without touching existing rows, and holds rather than guesses", async () => {
    const run = await submit("1-happy-path");
    // Undo version 2, as if this were the live database before the update.
    await pool().query(`drop table schema_version, receipts, record_changes; drop index vendors_email;
      alter table vendors drop column version, drop column updated_at; alter table pos drop column version, drop column updated_at, drop column receipt_needed;
      alter table runs drop column records, drop column billed_lines, drop column review;
      update pos set lines = (select jsonb_agg(l - 'id') from jsonb_array_elements(lines) l)`);
    await Promise.all([migrate(), migrate()]);
    await migrate();
    const po = await orderNow("PO-2026-1041");
    expect(po).toMatchObject({ billed: 84000, receiptNeeded: true, receipts: [], lines: [{ id: "l1" }, { id: "l2" }] });
    expect(po.billedLines).toMatchObject([{ lineId: null, quantity: null }]); // unknown, not zero
    expect(await getRun(run.id)).toMatchObject({ outcome: "approve", records: null });
    expect((await submit("7-email-before-update")).explanation).toContain("No delivery recorded");
  });
});

describe("emails that were not taken in", () => {
  const add = async (n: number) =>
    (await pool().query("insert into inbound_log (email_id, sender, subject, note, created_at) values ($1, 'someone@new.example', 'Invoice', 'Unknown sender', now() + $2 * interval '1 second') returning id", [`e${n}`, n])).rows[0].id as string;
  const mark = async (id: string, body: unknown) => (await postEmail(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })).status;
  const listed = async () => (await (await getRuns()).json()).inbound as { id: string; sender: string }[];
  beforeEach(async () => {
    vi.stubEnv("APP_PASSCODE", "test-only");
    cookie.value = "";
    return () => vi.stubEnv("APP_PASSCODE", undefined);
  });

  it("stay listed, newest first, until marked, and come back on undo", async () => {
    const [a, b] = [await add(1), await add(2)];
    await signIn("test-only");
    expect((await listed()).map((e) => e.id)).toEqual([b, a]);
    expect(await mark(b, { handled: true })).toBe(200);
    expect((await listed()).map((e) => e.id)).toEqual([a]);
    expect(await mark(b, { handled: false })).toBe(200);
    expect((await listed()).map((e) => e.id)).toEqual([b, a]);
  });
  it("need the passcode to mark, and hide addresses without it", async () => {
    const id = await add(1);
    expect(await mark(id, { handled: true })).toBe(401);
    expect(await listed()).toMatchObject([{ id, sender: "s•••@new.example" }]);
  });
  it("refuse an unknown email or action", async () => {
    const id = await add(1);
    await signIn("test-only");
    for (const wrong of ["999999", "abc", "1 or 1=1"]) expect(await mark(wrong, { handled: true })).toBe(404);
    for (const body of [null, {}, { handled: "yes" }]) expect(await mark(id, body)).toBe(400);
    expect(await listed()).toHaveLength(1);
  });
  it("are cleared by a reset", async () => {
    await add(1);
    await resetData();
    expect(await listed()).toEqual([]);
  });
  it("are still listed after updating a version 2 database", async () => {
    const id = await add(1);
    await pool().query("alter table inbound_log drop column handled_at; update schema_version set version = 2");
    await Promise.all([migrate(), migrate()]);
    expect(await listed()).toMatchObject([{ id }]);
  });
});
