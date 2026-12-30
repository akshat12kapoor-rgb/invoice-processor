import { money } from "@/components/ui";
import { lineSum, round2, taxableValue } from "@/lib/rules";
import type { Data } from "./data";

/** `text` marks values to compare by reading, such as two addresses, rather than amounts. */
type Figure = { label: string; value: string; bad?: boolean; text?: boolean };

const count = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * The two to four values that show the main problem at a glance. They only restate what was saved with the
 * decision. Null when the problem is not about numbers, or when more than one item is affected.
 */
export function keyFigures({ run, original }: Data): Figure[] | null {
  const open = new Map(run.findings?.filter((f) => f.status === "review" || f.status === "reject").map((f) => [f.code, f]));
  const po = run.records?.po;
  const lines = run.records?.lines ?? [];
  const e = run.extracted;

  const pair = (code: string, label: string, given: string): Figure[] | null => {
    const row = open.get(code)?.evidence?.find((x) => x.label === label);
    if (!row?.given || !row.onFile) return null;
    return [
      { label: given, value: row.given, bad: true, text: true },
      { label: "On file for this vendor", value: row.onFile, text: true },
    ];
  };

  if (open.has("duplicate_number") && e?.invoiceNumber && original?.invoiceNumber)
    return [
      { label: "This invoice", value: e.invoiceNumber, bad: true, text: true },
      { label: "Already received", value: original.invoiceNumber, text: true },
    ];
  if (open.has("gstin_mismatch")) return pair("gstin_mismatch", "GSTIN", "GSTIN on the invoice");
  if (open.has("sender_mismatch")) return pair("sender_mismatch", "Sent from", "Sent from");

  if (open.has("arithmetic") && e) {
    const [sum, stated] = [lineSum(e), e.taxIncludedInPrices ? e.total : taxableValue(e)];
    if (sum === null || stated === null || Math.abs(sum - stated) <= 1) return null;
    return [
      { label: "Items add up to", value: money(sum) },
      { label: "Invoice states", value: money(stated) },
      { label: "Difference", value: money(round2(Math.abs(stated - sum))), bad: true },
    ];
  }
  if (open.has("over_po") && po && run.taxable !== null)
    return [
      { label: "Order value", value: money(po.amount) },
      { label: "Billed earlier", value: money(po.billed) },
      { label: "This invoice", value: money(run.taxable) },
      { label: "Over by", value: money(round2(run.taxable + po.billed - po.amount)), bad: true },
    ];
  if (open.has("unit_price")) {
    const high = lines.filter((l) => l.priceTooHigh && l.po && l.unitPrice !== null);
    if (high.length !== 1) return null;
    return [
      { label: "Agreed rate", value: money(high[0].po!.unitPrice) },
      { label: "Billed rate", value: money(high[0].unitPrice) },
      { label: "Difference", value: money(round2(high[0].unitPrice! - high[0].po!.unitPrice)), bad: true },
    ];
  }
  if (open.has("receipt_short")) {
    const short = lines.filter((l) => l.po && l.notReceived > 0);
    if (!short.length || new Set(short.map((l) => l.po!.id)).size > 1) return null;
    const { po: item, received, notReceived } = short[0];
    return [
      { label: "Ordered", value: count(item!.quantity) },
      { label: short[0].billedBefore > 0 ? "Billed in total" : "Billed", value: count(received + notReceived) },
      { label: "Received", value: count(received) },
      { label: "Not received", value: count(notReceived), bad: true },
    ];
  }
  return null;
}
