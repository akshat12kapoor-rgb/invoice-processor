import type { BilledLine, Evidence, Extracted, Finding, LineCheck, PoLine, PurchaseOrder } from "../types";
import { RULES } from "./config";
import { itemKey, qty, round2, round3, similarity } from "./text";

// Compares invoice lines with PO lines and with what was delivered. Pure functions only.

export const receivedFor = (po: Pick<PurchaseOrder, "receipts">, lineId: string, exceptReceipt?: string) =>
  round3(po.receipts.filter((r) => r.id !== exceptReceipt).reduce((sum, r) => sum + (r.lines.find((l) => l.lineId === lineId)?.quantity ?? 0), 0));

export const billedFor = (po: Pick<PurchaseOrder, "billedLines">, lineId: string) =>
  round3(po.billedLines.filter((l) => l.lineId === lineId).reduce((sum, l) => sum + (l.quantity ?? 0), 0));

/**
 * Finds the PO line an invoice line refers to. Identical text wins, then the most words in common, then
 * the details (5-ply or 3-ply), then a matching price. `sure` is false when two lines still fit equally
 * well or the match is weak: good enough to compare prices, not to prove a delivery.
 */
export function matchLine(description: string, unitPrice: number | null, lines: PoLine[]): { line: PoLine | null; sure: boolean } {
  const key = itemKey(description);
  const same = lines.filter((l) => itemKey(l.description) === key);
  if (same.length === 1) return { line: same[0], sure: true };

  const ranked = lines
    .map((line) => ({
      line,
      score: similarity(description, line.description),
      detail: similarity(description, line.description, { shortest: 1 }),
      gap: unitPrice === null ? 0 : Math.abs(round2(unitPrice - line.unitPrice)),
    }))
    .filter((x) => x.score >= RULES.itemMatch)
    .sort((a, b) => b.score - a.score || b.detail - a.detail || a.gap - b.gap);
  const [first, second] = ranked;
  if (!first) return { line: null, sure: false };
  const tied = second && second.score === first.score && second.detail === first.detail;
  // Only an exact price settles a tie, and only if the other line's price is different.
  const settledByPrice = tied && unitPrice !== null && first.gap === 0 && second.gap > 0;
  return { line: first.line, sure: first.score >= RULES.itemMatchSure && (!tied || settledByPrice) };
}

export function compareLines(e: Extracted, taxable: number | null, po: PurchaseOrder | null): LineCheck[] {
  // PO prices exclude GST, so take it out of tax-inclusive prices first.
  const implied = taxable && e.total !== null ? (e.total / taxable - 1) * 100 : null;
  const rate = e.taxIncludedInPrices ? (e.taxRatePercent ?? implied) : 0;
  const checks = e.lines.map((l): LineCheck => {
    // With no price printed, the amount and quantity still give one away.
    const printed = l.unitPrice ?? (l.amount !== null && l.quantity ? l.amount / l.quantity : null);
    const unitPrice = printed === null || rate === null ? null : round2(printed / (1 + rate / 100));
    const { line, sure } = matchLine(l.description, unitPrice, po?.lines ?? []);
    return {
      description: l.description,
      quantity: l.quantity,
      unitPrice,
      amount: l.amount,
      po: line,
      sure: sure && l.quantity !== null && l.quantity > 0,
      billedBefore: line && po ? billedFor(po, line.id) : 0,
      received: line && po ? receivedFor(po, line.id) : 0,
      priceTooHigh: Boolean(line && unitPrice !== null && unitPrice > round2(line.unitPrice * (1 + RULES.unitPriceTolerancePercent / 100))),
      notReceived: 0,
    };
  });
  if (!po?.receiptNeeded) return checks;
  // Two invoice lines can draw on the same PO line, so compare their total.
  return checks.map((c) => {
    if (!c.po || !c.sure) return c;
    const now = checks.filter((o) => o.sure && o.po?.id === c.po!.id).reduce((sum, o) => sum + o.quantity!, 0);
    return { ...c, notReceived: Math.max(0, round3(c.billedBefore + now - c.received)) };
  });
}

/** What this invoice adds to the PO's billed quantities once it is approved. */
export function toBilledLines(lines: LineCheck[]): BilledLine[] {
  // An invoice that lists no items still billed something, so the PO's running quantity becomes unknown.
  if (!lines.length) return [{ lineId: null, description: "an invoice that lists no items", quantity: null }];
  return lines.map((l) => (l.sure ? { lineId: l.po!.id, description: l.description, quantity: l.quantity } : { lineId: null, description: l.description, quantity: l.quantity }));
}

/** Every unit billed must have been received. */
export function checkReceipt(lines: LineCheck[], po: PurchaseOrder | null): Finding[] {
  if (!po) return [];
  const link = { kind: "order", id: po.number, label: po.number } as const;
  const hold = (code: string, title: string, detail: string, extra: Partial<Finding> = {}): Finding[] => [{ code, status: "review", title, detail, ...extra }];

  if (!po.receiptNeeded)
    return [{ code: "receipt_not_needed", status: "pass", title: "No receipt needed", detail: `${po.number} is marked as not needing one, for example because it is a service.` }];

  if (!po.receipts.length)
    return hold("receipt_none", "No delivery recorded", `Nothing has been recorded as received on ${po.number}, so there is no proof the goods arrived.`, {
      evidence: [{ label: "Delivery", source: "invoice", given: "Goods billed", onFile: "No receipt", matches: false, link }],
    });

  const unknown = po.billedLines.find((l) => l.lineId === null || l.quantity === null);
  if (unknown)
    return hold("receipt_history", "Earlier quantities are unknown", `An approved invoice on ${po.number} billed "${unknown.description}", which could not be tied to a PO line. The quantity billed so far is therefore unknown.`);

  if (!lines.length) return hold("receipt_unclear", "Delivery cannot be checked", "The invoice lists no items, so there is no quantity to compare with what was received.", {
      vendorQuery: "The invoice does not list the items and quantities. Please send a copy that does.",
    });

  const unsure = lines.filter((l) => !l.sure);
  if (unsure.length)
    return hold("receipt_unclear", "Delivery cannot be checked", `Could not tie these to one item and quantity on ${po.number}: ${unsure.map((l) => `"${l.description}"`).join(", ")}.`);

  const evidence: Evidence[] = [];
  const short: string[] = [];
  for (const line of po.lines) {
    const here = lines.filter((l) => l.po!.id === line.id);
    if (!here.length) continue;
    const before = here[0].billedBefore;
    const now = round3(here.reduce((sum, l) => sum + l.quantity!, 0));
    const received = here[0].received;
    const missing = here[0].notReceived;
    evidence.push({
      label: line.description,
      source: "invoice",
      given: before ? `${qty(now)} billed, after ${qty(before)} earlier` : `${qty(now)} billed`,
      onFile: `${qty(received)} received`,
      matches: missing === 0,
      link,
    });
    if (missing > 0)
      short.push(`"${line.description}": ${qty(round3(before + now))} billed in total, but ${qty(received)} received, so ${qty(missing)} not delivered yet`);
  }
  if (short.length)
    return hold("receipt_short", "Bills more than was delivered", `${short.join(". ")}.`, {
      evidence,
      vendorQuery: `Our delivery records for ${po.number} do not cover this invoice. ${short.join(". ")}. Please confirm the delivery, or send a corrected invoice.`,
    });
  const count = po.receipts.length;
  return [
    {
      code: "receipt_ok",
      status: "pass",
      title: "Everything billed was received",
      detail: `Covered by ${count === 1 ? `delivery ${po.receipts[0].reference}` : `${count} deliveries`} on ${po.number}.`,
      evidence,
    },
  ];
}
