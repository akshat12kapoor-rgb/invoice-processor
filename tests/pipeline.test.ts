import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Always the local test database: these tests erase everything they touch.
beforeAll(() => {
  vi.stubEnv("DATABASE_URL", "postgres://postgres:local@127.0.0.1:5433/invoices_test");
  vi.stubEnv("EXTRACTOR", "fixture");
  for (const k of ["VERCEL", "BLOB_READ_WRITE_TOKEN", "RESEND_API_KEY", "DEMO_VENDOR_EMAIL"]) vi.stubEnv(k, "");
});

import { getPos, getRun, pool } from "../lib/db";
import * as extractor from "../lib/extract";
import { createRun, processRun, retryRun, reviewRun } from "../lib/pipeline/run";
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
    expect(events.rows).toHaveLength(8);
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
