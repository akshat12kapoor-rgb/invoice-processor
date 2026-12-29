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

/** Points at the record a value came from, so a person can open it. */
export type RecordLink = { kind: "vendor" | "order" | "run"; id: string; label: string };

/** One value from the invoice or email beside the value we hold. `matches` is null when there is nothing to compare. */
export type Evidence = {
  label: string;
  source: "invoice" | "email";
  given: string | null;
  onFile: string | null;
  matches: boolean | null;
  link?: RecordLink;
};

export type Finding = {
  code: string;
  /** pass = check passed, note = worth knowing but does not change the outcome. */
  status: "pass" | "note" | "review" | "reject";
  title: string;
  detail: string;
  fraud?: boolean;
  /** Question to put to the vendor, when they are the one who can fix it. */
  vendorQuery?: string;
  evidence?: Evidence[];
};

export type Vendor = {
  id: string;
  name: string;
  gstin: string;
  email: string;
  status: "approved" | "pending";
  /** Goes up by one with every edit, so stale forms and changed records can be spotted. */
  version: number;
  emailChangedAt?: string | null;
  gstinChangedAt?: string | null;
};

/** `id` never changes, so receipts and past invoices stay tied to a line when its text is edited. */
export type PoLine = { id: string; description: string; quantity: number; unitPrice: number };

export type Receipt = {
  id: string;
  receivedOn: string; // YYYY-MM-DD
  reference: string;
  lines: { lineId: string; quantity: number }[];
  version: number;
};

/** What an approved invoice billed. `lineId` or `quantity` is null when it could not be tied to the PO. */
export type BilledLine = { lineId: string | null; description: string; quantity: number | null };

export type PurchaseOrder = {
  number: string;
  vendorId: string;
  description: string;
  amount: number; // excludes GST
  billed: number; // taxable value of invoices already approved
  status: "open" | "closed";
  lines: PoLine[];
  receiptNeeded: boolean;
  receipts: Receipt[];
  billedLines: BilledLine[]; // from approved invoices
  version: number;
};

/** One invoice line beside its PO line and what has been delivered. */
export type LineCheck = {
  description: string;
  quantity: number | null;
  unitPrice: number | null; // before tax
  amount: number | null;
  po: PoLine | null;
  /** False when the item might be a different one, so delivery cannot be proved. */
  sure: boolean;
  billedBefore: number;
  received: number;
  priceTooHigh: boolean;
  notReceived: number;
};

/** The record values a decision was based on, saved with it. Later edits never change this. */
export type Snapshot = {
  at: string;
  vendor: Vendor | null;
  po: PurchaseOrder | null;
  lines: LineCheck[];
  rules: Record<string, string | number>;
};

export type RecordKind = "vendor" | "order" | "receipt";
export type FieldChange = { field: string; old: string | null; new: string | null };
export type RecordChange = {
  id: number;
  kind: RecordKind;
  /** Vendor id, or PO number for both orders and their receipts. */
  recordId: string;
  label: string;
  action: "added" | "edited" | "deleted";
  changes: FieldChange[];
  reason: string;
  at: string;
};
export type Warning = { code: string; text: string };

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
  { id: "receipt", label: "Check delivery", about: "Was everything billed received?" },
  { id: "decide", label: "Decide", about: "Apply the rules and explain" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];
