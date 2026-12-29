import { RULES } from "./config";

// Small helpers shared by every rule.

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Quantities may be fractional (kg, hours), so keep three decimals and drop floating point noise. */
export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export const qty = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export const close = (a: number, b: number, tolerance: number = RULES.roundingTolerance) =>
  Math.abs(round2(a - b)) <= tolerance;

/** "OFS/2026/0117" and "ofs-2026-117" are the same number. Separators are kept so 1-12 and 11-2 stay different. */
export function normaliseRef(ref: string | null): string | null {
  const runs = ref?.toUpperCase().match(/[A-Z]+|\d+/g);
  if (!runs) return null;
  return runs.map((r) => (/^\d/.test(r) ? r.replace(/^0+(?=\d)/, "") : r)).join("-");
}

/** Vendors often drop the prefix, so "2026-1041" and "PO-2026-1041" are the same order. */
export const orderKey = (ref: string | null) => normaliseRef(ref)?.replace(/^PO-/, "") ?? null;

/** Item text without case or punctuation. Two lines with the same key cannot be told apart. */
export const itemKey = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

const STOP = new Set(["the", "and", "for", "of", "per", "to", "with", "pvt", "ltd", "private", "limited", "llp", "co"]);
const words = (s: string, shortest: number) =>
  new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= shortest && !STOP.has(w)));

/** Share of words two texts have in common, 0 to 1. Single characters only count when asked for, e.g. to tell 5-ply from 3-ply. */
export function similarity(a: string, b: string, { shortest = 2 } = {}): number {
  const x = words(a, shortest);
  const y = words(b, shortest);
  if (!x.size || !y.size) return 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size);
}
