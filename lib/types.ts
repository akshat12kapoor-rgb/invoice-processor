export type InvoiceLine = {
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
};

/** What the AI reads from the page. Anything not printed on the invoice is null. */
export type Extracted = {
  vendorName: string | null;
  vendorGstin: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null; // YYYY-MM-DD
  currency: string | null;
  poReference: string | null;
  lines: InvoiceLine[];
  taxableAmount: number | null;
  taxAmount: number | null;
  taxRatePercent: number | null;
  taxIncludedInPrices: boolean | null;
  total: number | null;
};

export type Outcome = "approve" | "review" | "reject";

export type Finding = {
  code: string;
  /** pass = check passed, note = worth knowing but does not change the outcome. */
  status: "pass" | "note" | "review" | "reject";
  title: string;
  detail: string;
  fraud?: boolean;
  /** Question to put to the vendor, when they are the one who can fix it. */
  vendorQuery?: string;
};

export type Vendor = {
  id: string;
  name: string;
  gstin: string;
  email: string;
  status: "approved" | "pending";
};

export type PoLine = { description: string; quantity: number; unitPrice: number };

export type PurchaseOrder = {
  number: string;
  vendorId: string;
  description: string;
  amount: number; // excludes GST
  billed: number; // taxable value of invoices already approved
  status: "open" | "closed";
  lines: PoLine[];
};

export type PriorInvoice = {
  runId: string;
  fileHash: string;
  vendorId: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  total: number | null;
};

export type PoCandidate = { number: string; description: string; score: number; reasons: string[] };

export const STAGES = [
  { id: "intake", label: "Intake", about: "Check the file and store it" },
  { id: "extract", label: "Read invoice", about: "AI reads the fields from the page" },
  { id: "validate", label: "Check completeness", about: "Required fields and arithmetic" },
  { id: "vendor", label: "Verify vendor", about: "Approved list, GSTIN and sender" },
  { id: "duplicate", label: "Check duplicates", about: "Has this been billed before?" },
  { id: "po", label: "Match purchase order", about: "Quoted or inferred PO" },
  { id: "amount", label: "Compare amounts", about: "Remaining PO balance and unit prices" },
  { id: "decide", label: "Decide", about: "Apply the rules and explain" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];
