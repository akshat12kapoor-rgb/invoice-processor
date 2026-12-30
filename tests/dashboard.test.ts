import { describe, expect, it } from "vitest";
import { emailStep, figures, LIMIT, whyHeld, type Row } from "../app/dashboard/figures";

const now = Date.parse("2026-12-30T12:00:00Z");
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
const row = (over: Partial<Row>, days = 1): Row => ({
  id: "x", source: "upload", filename: "a.pdf", sender: null, status: "done", outcome: "approve", final_status: "approved", fraud: false, explanation: null, po_number: null,
  created_at: daysAgo(days), started_at: daysAgo(days), finished_at: daysAgo(days), reply_status: null, vendor: null, invoice_number: null, total: 100, ...over,
});
const held = { outcome: "review", final_status: null };

describe("dashboard figures", () => {
  it("counts exactly 30 days, and not a moment more", () => {
    expect(figures([row({}, 30), row({}, 30.001)], now)).toMatchObject({ processed: 1, approved: 1 });
  });
  it("counts everything waiting, however old, and only adds up known totals", () => {
    const f = figures([row(held, 90), row({ ...held, total: null }), row({ status: "failed", outcome: null, final_status: null, total: null })], now);
    expect(f).toMatchObject({ queue: 3, onHold: 100, oldest: daysAgo(90), processed: 1 });
  });
  it("tells automatic approvals from a person's and from history", () => {
    const f = figures([row({}), row({ ...held, final_status: "approved" }), row({ source: "seed" }), row({ outcome: "reject", final_status: "rejected" })], now);
    expect(f).toMatchObject({ approved: 3, automatic: 1, rejected: 1, processed: 4, queue: 0, oldest: null });
  });
  it("leaves out invoices still being processed", () => {
    expect(figures([row({ status: "running", outcome: null, final_status: null, finished_at: null })], now)).toMatchObject({ queue: 0, processed: 0 });
  });
  it("says so when the server's list is too short to count from", () => {
    const full = Array.from({ length: LIMIT }, () => row({}));
    expect(figures(full, now).atLeast).toBe(true);
    expect(figures([...full.slice(1), row({}, 40)], now).atLeast).toBe(false);
    expect(figures(full.slice(1), now).atLeast).toBe(false);
  });
});

describe("dashboard wording", () => {
  it("splits an explanation into a heading and its detail", () => {
    expect(whyHeld(row({ ...held, explanation: "Held for a person to check, with a fraud warning. Wrong sender: On file: a@b.example." }))).toEqual(["Wrong sender", "On file: a@b.example."]);
    expect(whyHeld(row({ ...held, explanation: "Held for a person to check. Only this." }))).toEqual(["Only this", ""]);
    expect(whyHeld(row({ status: "failed" }))[0]).toBe("Processing stopped");
  });
  it("gives each kind of skipped email its own next step", () => {
    expect(emailStep("Unknown sender, so it was not opened")).toMatchObject({ vendors: true });
    expect(emailStep("No PDF attached").step).toContain("as a PDF");
    expect(emailStep("Only the first 5 of 7 PDFs were taken in").step).toContain("missing files");
  });
});
