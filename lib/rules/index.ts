import type {
  Evidence,
  Extracted,
  Finding,
  LineCheck,
  Outcome,
  PoCandidate,
  PriorInvoice,
  PurchaseOrder,
  Vendor,
} from "../types";
import { RULES } from "./config";
import { compareLines } from "./lines";
import { close, inr, normaliseRef, orderKey, round2, similarity } from "./text";

// Pure functions only: no AI, database or network. Same input, same decision.

export { inr, itemKey, normaliseRef, orderKey, qty, round2, round3, similarity } from "./text";
export * from "./lines";

const pass = (code: string, title: string, detail: string, evidence?: Evidence[]): Finding => ({ code, status: "pass", title, detail, evidence });
const review = (code: string, title: string, detail: string, extra: Partial<Finding> = {}): Finding => ({
  code,
  status: "review",
  title,
  detail,
  ...extra,
});

// ---------------------------------------------------------------- completeness

export function lineSum(e: Extracted): number | null {
  if (!e.lines.length || e.lines.some((l) => l.amount === null)) return null;
  return round2(e.lines.reduce((sum, l) => sum + (l.amount ?? 0), 0));
}

/** Value before GST, which is what POs are written in. Null when it cannot be worked out safely. */
export function taxableValue(e: Extracted): number | null {
  if (e.taxIncludedInPrices) {
    if (e.total === null) return null;
    if (e.taxAmount !== null) return round2(e.total - e.taxAmount);
    if (e.taxRatePercent !== null) return round2(e.total / (1 + e.taxRatePercent / 100));
    return null;
  }
  if (e.taxableAmount !== null) return e.taxableAmount;
  if (e.total !== null && e.taxAmount !== null) return round2(e.total - e.taxAmount);
  return null;
}

export function checkCompleteness(e: Extracted): Finding[] {
  const out: Finding[] = [];
  const missing = [
    e.vendorName === null && "vendor name",
    e.invoiceNumber === null && "invoice number",
    e.invoiceDate === null && "invoice date",
    e.total === null && "total",
  ].filter(Boolean) as string[];

  out.push(
    missing.length
      ? review("missing_fields", "Required details are missing", `Not found on the invoice: ${missing.join(", ")}.`, {
          vendorQuery: `The invoice does not show: ${missing.join(", ")}. Please send a corrected copy.`,
        })
      : pass("missing_fields", "All required details present", "Vendor, invoice number, date and total were found."),
  );

  if (e.currency !== null && e.currency.toUpperCase() !== RULES.currency) {
    out.push(
      review("currency", "Unexpected currency", `Invoice is in ${e.currency}; purchase orders are in ${RULES.currency}.`, {
        vendorQuery: `The invoice is in ${e.currency}, but our purchase orders are in ${RULES.currency}. Please confirm the amount in ${RULES.currency}.`,
        evidence: [{ label: "Currency", source: "invoice", given: e.currency, onFile: RULES.currency, matches: false }],
      }),
    );
  }

  out.push(...checkArithmetic(e));
  return out;
}

export function checkArithmetic(e: Extracted): Finding[] {
  const problems: string[] = [];
  const sum = lineSum(e);
  const taxable = taxableValue(e);

  for (const l of e.lines) {
    if (l.quantity !== null && l.unitPrice !== null && l.amount !== null) {
      const expected = round2(l.quantity * l.unitPrice);
      if (!close(expected, l.amount))
        problems.push(`"${l.description}" shows ${inr(l.amount)}, but ${l.quantity} × ${inr(l.unitPrice)} is ${inr(expected)}`);
    }
  }

  // With tax-inclusive prices the lines add up to the total; otherwise to the pre-tax value.
  const linesShouldEqual = e.taxIncludedInPrices ? e.total : taxable;
  if (sum !== null && linesShouldEqual !== null && !close(sum, linesShouldEqual)) {
    problems.push(
      `the line items add up to ${inr(sum)}, but the invoice states ${inr(linesShouldEqual)} (a difference of ${inr(
        round2(Math.abs(sum - linesShouldEqual)),
      )})`,
    );
  }

  if (!e.taxIncludedInPrices && e.taxableAmount !== null && e.taxAmount !== null && e.total !== null) {
    const expected = round2(e.taxableAmount + e.taxAmount);
    if (!close(expected, e.total))
      problems.push(`${inr(e.taxableAmount)} plus ${inr(e.taxAmount)} tax is ${inr(expected)}, but the total says ${inr(e.total)}`);
  }

  const evidence: Evidence[] = [];
  if (sum !== null && linesShouldEqual !== null)
    evidence.push({ label: e.taxIncludedInPrices ? "Total stated" : "Subtotal stated", source: "invoice", given: inr(linesShouldEqual), onFile: `Its line items add up to ${inr(sum)}`, matches: close(sum, linesShouldEqual) });
  if (!e.taxIncludedInPrices && e.taxableAmount !== null && e.taxAmount !== null && e.total !== null) {
    const expected = round2(e.taxableAmount + e.taxAmount);
    evidence.push({ label: "Total stated", source: "invoice", given: inr(e.total), onFile: `Subtotal plus tax is ${inr(expected)}`, matches: close(expected, e.total) });
  }

  if (problems.length) {
    const text = problems.join("; ");
    return [
      review("arithmetic", "The numbers do not add up", text[0].toUpperCase() + text.slice(1) + ".", {
        vendorQuery: `The amounts do not add up: ${text}. Please check and send a corrected invoice.`,
        evidence,
      }),
    ];
  }

  if (e.total !== null && taxable === null) {
    return [
      review("tax_unclear", "Tax cannot be separated", "The invoice gives neither a tax amount nor a tax rate, so its pre-tax value is unknown.", {
        vendorQuery: "The invoice does not show the GST amount or rate. Please send a tax invoice that shows it.",
      }),
    ];
  }
  if (e.total === null) return [];

  const how = e.taxIncludedInPrices
    ? "GST is included in the prices; the pre-tax value is"
    : "Line items and tax agree with the total; the pre-tax value is";
  return [pass("arithmetic", "The numbers add up", `${how} ${inr(taxable!)}.`, evidence)];
}

export const hasArithmeticProblem = (findings: Finding[]) =>
  findings.some((f) => f.code === "arithmetic" && f.status === "review");

// ---------------------------------------------------------------- vendor

const cleanGstin = (g: string) => g.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** GSTIN is the reliable identifier; the name is only used when no GSTIN matches. */
export function findVendor(e: Extracted, vendors: Vendor[]): Vendor | null {
  if (e.vendorGstin) {
    const gstin = cleanGstin(e.vendorGstin);
    const hit = vendors.find((v) => v.gstin === gstin);
    if (hit) return hit;
  }
  if (!e.vendorName) return null;
  const ranked = vendors
    .map((v) => ({ v, score: similarity(e.vendorName!, v.name) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0] && ranked[0].score >= 0.75 ? ranked[0].v : null;
}

export const bareEmail = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

const day = (at: string | Date) => new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export function checkVendor(
  e: Extracted,
  vendor: Vendor | null,
  sender: string | null,
  context: { vendors?: Vendor[]; now?: Date } = {},
): Finding[] {
  const from = sender ? bareEmail(sender) : null;
  const owner = from ? (context.vendors?.find((v) => v.email.toLowerCase() === from) ?? null) : null;
  if (!vendor) {
    const evidence: Evidence[] = [{ label: "Vendor", source: "invoice", given: e.vendorName, onFile: null, matches: false }];
    if (from)
      evidence.push({ label: "Sent from", source: "email", given: from, onFile: owner ? `${owner.name}'s address` : null, matches: null, link: owner ? vendorLink(owner) : undefined });
    return [review("vendor_unknown", "Vendor is not on our list", `"${e.vendorName ?? "Unknown vendor"}" does not match any vendor we know.`, { evidence })];
  }

  const link = vendorLink(vendor);
  const out: Finding[] = [];
  const listed: Evidence[] = [
    { label: "Vendor", source: "invoice", given: e.vendorName, onFile: `${vendor.name}, ${vendor.status === "approved" ? "approved" : "approval pending"}`, matches: vendor.status === "approved", link },
  ];
  out.push(
    vendor.status === "approved"
      ? pass("vendor_approved", "Approved vendor", `${vendor.name} is on the approved list.`, listed)
      : review("vendor_unapproved", "Vendor is not approved yet", `${vendor.name} is known, but its approval is still pending.`, { evidence: listed }),
  );

  const gstin = (matches: boolean): Evidence[] => [{ label: "GSTIN", source: "invoice", given: e.vendorGstin, onFile: vendor.gstin, matches, link }];
  if (!e.vendorGstin) {
    out.push(
      review("gstin_missing", "No GSTIN on the invoice", `Expected ${vendor.gstin} for ${vendor.name}.`, {
        vendorQuery: "The invoice does not show your GSTIN. Please send a copy that includes it.",
        evidence: gstin(false),
      }),
    );
  } else if (cleanGstin(e.vendorGstin) !== vendor.gstin) {
    out.push(
      review(
        "gstin_mismatch",
        "GSTIN does not match our records",
        `The invoice shows ${e.vendorGstin}; our record for ${vendor.name} is ${vendor.gstin}.`,
        { fraud: true, evidence: gstin(false) },
      ),
    );
  } else {
    out.push(pass("gstin_match", "GSTIN matches", `${vendor.gstin} matches our record.`, gstin(true)));
  }

  if (from) {
    const matches = from === vendor.email.toLowerCase();
    const evidence: Evidence[] = [{ label: "Sent from", source: "email", given: from, onFile: vendor.email, matches, link }];
    if (!matches && owner) evidence.push({ label: "Whose address is it?", source: "email", given: from, onFile: owner.name, matches: false, link: vendorLink(owner) });
    out.push(
      matches
        ? pass("sender_match", "Sender address matches", "The email came from the address we hold for this vendor. This supports the invoice but does not prove it is genuine.", evidence)
        : review(
            "sender_mismatch",
            "Email came from a different address",
            `Sent from ${from}. On file for ${vendor.name}: ${vendor.email}. Does not match.${owner ? ` That address belongs to another vendor, ${owner.name}.` : ""}`,
            { fraud: true, evidence },
          ),
    );
  }

  // Changing a vendor's details and then invoicing is a common fraud, so a recent change is always pointed out.
  for (const [what, at] of [["email", vendor.emailChangedAt], ["GSTIN", vendor.gstinChangedAt]] as const) {
    if (!at || !context.now || (context.now.getTime() - new Date(at).getTime()) / 86_400_000 > RULES.recentChangeDays) continue;
    out.push({
      code: "vendor_changed",
      status: "note",
      title: `${vendor.name}'s ${what} on file changed recently`,
      detail: `It was changed on ${day(at)}. The reason is in the vendor's history.`,
      evidence: [{ label: `${what === "email" ? "Email" : "GSTIN"} on file`, source: "invoice", given: null, onFile: `Changed ${day(at)}`, matches: null, link }],
    });
  }
  return out;
}

const vendorLink = (v: Vendor) => ({ kind: "vendor", id: v.id, label: v.name }) as const;
const orderLink = (po: { number: string }) => ({ kind: "order", id: po.number, label: po.number }) as const;

// ---------------------------------------------------------------- duplicates

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** `prior` must contain only approved and in-review invoices: a rejected one may be sent again. */
export function checkDuplicate(
  e: Extracted,
  vendorId: string | null,
  fileHash: string,
  prior: PriorInvoice[],
): { findings: Finding[]; duplicateOf: string | null } {
  const sameFile = prior.find((p) => p.fileHash === fileHash);
  if (sameFile)
    return {
      duplicateOf: sameFile.runId,
      findings: [
        {
          code: "duplicate_file",
          status: "reject",
          title: "This exact file was already processed",
          detail: `It is identical to invoice ${sameFile.invoiceNumber ?? "(no number)"}.`,
          evidence: [{ label: "File", source: "invoice", given: "This PDF", onFile: "Same file, already processed", matches: false, link: runLink(sameFile) }],
        },
      ],
    };

  const number = normaliseRef(e.invoiceNumber);
  const sameVendor = vendorId ? prior.filter((p) => p.vendorId === vendorId) : [];
  const sameNumber = number && sameVendor.find((p) => normaliseRef(p.invoiceNumber) === number);
  if (sameNumber) {
    const written =
      sameNumber.invoiceNumber === e.invoiceNumber
        ? `Invoice ${e.invoiceNumber} from this vendor is already in the system.`
        : `"${e.invoiceNumber}" is the same invoice as "${sameNumber.invoiceNumber}", written differently.`;
    return {
      duplicateOf: sameNumber.runId,
      findings: [
        {
          code: "duplicate_number",
          status: "reject",
          title: "Already received from this vendor",
          detail: written,
          evidence: [{ label: "Invoice number", source: "invoice", given: e.invoiceNumber, onFile: `${sameNumber.invoiceNumber}, already received`, matches: false, link: runLink(sameNumber) }],
        },
      ],
    };
  }

  const similar = sameVendor.find(
    (p) =>
      p.total !== null &&
      e.total !== null &&
      close(p.total, e.total) &&
      p.invoiceDate !== null &&
      e.invoiceDate !== null &&
      daysBetween(p.invoiceDate, e.invoiceDate) <= RULES.nearDuplicateDays,
  );
  if (similar)
    return {
      duplicateOf: similar.runId,
      findings: [
        review(
          "duplicate_possible",
          "Looks similar to an earlier invoice",
          `Same vendor and amount as ${similar.invoiceNumber ?? "an earlier invoice"}, dated ${similar.invoiceDate}. It could be a duplicate or a genuine instalment.`,
          {
            evidence: [
              { label: "Total", source: "invoice", given: inr(e.total!), onFile: `${inr(similar.total!)} on ${similar.invoiceNumber ?? "an earlier invoice"}`, matches: false, link: runLink(similar) },
              { label: "Invoice date", source: "invoice", given: e.invoiceDate, onFile: similar.invoiceDate, matches: false },
            ],
          },
        ),
      ],
    };

  return {
    duplicateOf: null,
    findings: [
      pass("duplicate", "Not a duplicate", "No earlier invoice has this file, number or amount.", [
        { label: "Invoice number", source: "invoice", given: e.invoiceNumber, onFile: "Not seen before", matches: true },
      ]),
    ],
  };
}

const runLink = (p: PriorInvoice) => ({ kind: "run", id: p.runId, label: p.invoiceNumber ?? "earlier invoice" }) as const;

// ---------------------------------------------------------------- PO matching

export const remaining = (po: PurchaseOrder) => round2(po.amount - po.billed);
export const poTolerance = (po: PurchaseOrder) =>
  round2(Math.min((po.amount * RULES.poTolerancePercent) / 100, RULES.poToleranceMax));

/** Up to 50 points for the amount and 50 for what was bought. */
export function scorePo(e: Extracted, taxable: number | null, po: PurchaseOrder): PoCandidate {
  const reasons: string[] = [];
  let score = 0;
  const left = remaining(po);

  if (taxable !== null) {
    if (close(taxable, left, poTolerance(po))) {
      score += 50;
      reasons.push(`amount matches the ${inr(left)} remaining`);
    } else if (taxable < left) {
      score += 25;
      reasons.push(`amount fits within the ${inr(left)} remaining`);
    } else {
      reasons.push(`amount is more than the ${inr(left)} remaining`);
    }
  }

  if (e.lines.length) {
    const best = e.lines.map((l) =>
      Math.max(
        0,
        ...po.lines.map(
          (p) => similarity(l.description, p.description) * (l.unitPrice === null || close(l.unitPrice, p.unitPrice) ? 1 : 0.5),
        ),
      ),
    );
    const average = best.reduce((a, b) => a + b, 0) / best.length;
    score += Math.round(average * 50);
    reasons.push(average >= 0.75 ? "items match" : average >= 0.4 ? "items partly match" : "items differ");
  }
  return { number: po.number, description: po.description, score, reasons };
}

export function matchPo(
  e: Extracted,
  taxable: number | null,
  vendorId: string | null,
  pos: PurchaseOrder[],
): { findings: Finding[]; po: PurchaseOrder | null; candidates: PoCandidate[] } {
  const candidates = pos
    .filter((p) => vendorId !== null && p.vendorId === vendorId && p.status === "open")
    .map((p) => scorePo(e, taxable, p))
    .sort((a, b) => b.score - a.score);

  if (e.poReference) {
    const ref = orderKey(e.poReference);
    const po = pos.find((p) => orderKey(p.number) === ref);
    const ask = {
      vendorQuery: `We could not match PO reference "${e.poReference}" to an open order with you. Please confirm the PO number.`,
    };
    const evidence = (onFile: string | null, matches: boolean): Evidence[] => [
      { label: "PO number", source: "invoice", given: e.poReference, onFile, matches, link: po ? orderLink(po) : undefined },
    ];
    if (!po)
      return {
        po: null,
        candidates,
        findings: [review("po_not_found", "Quoted PO does not exist", `No purchase order matches "${e.poReference}".`, { ...ask, evidence: evidence(null, false) })],
      };
    if (vendorId !== null && po.vendorId !== vendorId)
      return {
        po: null,
        candidates,
        findings: [
          review("po_wrong_vendor", "Quoted PO belongs to another vendor", `${po.number} was not issued to this vendor.`, {
            ...ask,
            evidence: evidence(`${po.number}, issued to another vendor`, false),
          }),
        ],
      };
    if (po.status === "closed")
      return {
        po,
        candidates,
        findings: [
          review("po_closed", "Purchase order is closed", `${po.number} is closed, so nothing more should be billed to it.`, { evidence: evidence(`${po.number}, closed`, false) }),
        ],
      };
    return {
      po,
      candidates,
      findings: [pass("po_match", "Purchase order found", `The invoice quotes ${po.number}: ${po.description}.`, evidence(`${po.number}, open`, true))],
    };
  }

  const [first, second] = candidates;
  if (!first || first.score < RULES.poMinScore)
    return {
      po: null,
      candidates,
      findings: [
        review("po_none", "No matching purchase order", "The invoice quotes no PO, and none of this vendor's open orders is a good enough match.", {
          vendorQuery: "The invoice does not quote a purchase order. Please tell us which PO it relates to.",
          evidence: [{ label: "PO number", source: "invoice", given: null, onFile: "No open order is a good match", matches: false }],
        }),
      ],
    };
  if (second && first.score - second.score < RULES.poMinLead)
    return {
      po: null,
      candidates,
      findings: [
        review(
          "po_ambiguous",
          "More than one purchase order fits",
          `The invoice quotes no PO. ${first.number} (${first.score}/100) and ${second.number} (${second.score}/100) are too close to choose between safely.`,
          {
            vendorQuery: `The invoice does not quote a purchase order, and it could relate to ${first.number} or ${second.number}. Please confirm which one.`,
            evidence: [first, second].map((c) => ({
              label: "Possible order",
              source: "invoice" as const,
              given: "No PO quoted",
              onFile: `${c.number}, ${c.description} (${c.score}/100)`,
              matches: null,
              link: orderLink(c),
            })),
          },
        ),
      ],
    };
  return {
    po: pos.find((p) => p.number === first.number)!,
    candidates,
    findings: [
      pass("po_inferred", "Purchase order inferred", `The invoice quotes no PO, but ${first.number} is a clear match (${first.score}/100): ${first.reasons.join(", ")}.`, [
        { label: "PO number", source: "invoice", given: "Not quoted", onFile: `${first.number} fits (${first.score}/100)`, matches: true, link: orderLink(first) },
      ]),
    ],
  };
}

// ---------------------------------------------------------------- amounts

export function checkAmount(
  e: Extracted,
  taxable: number | null,
  po: PurchaseOrder | null,
  lines: LineCheck[] = compareLines(e, taxable, po),
): Finding[] {
  if (!po) return [];
  const out: Finding[] = [];

  if (taxable === null) {
    out.push(review("amount_unknown", "Amount could not be compared", "The invoice's pre-tax value is unknown."));
  } else {
    const left = remaining(po);
    const tolerance = poTolerance(po);
    const over = round2(taxable - left);
    const evidence: Evidence[] = [
      {
        label: "Amount before tax",
        source: "invoice",
        given: inr(taxable),
        onFile: `${inr(left)} left of ${inr(po.amount)}`,
        matches: over <= tolerance,
        link: orderLink(po),
      },
    ];
    const history = po.billed > 0 ? ` ${inr(po.billed)} of ${inr(po.amount)} was already billed.` : "";
    if (over > tolerance) {
      out.push(
        review(
          "over_po",
          "Bills more than the PO has left",
          `This invoice is ${inr(taxable)} before tax, but ${po.number} has ${inr(left)} left.${history} It is ${inr(over)} over, beyond the ${inr(tolerance)} allowed.`,
          {
            vendorQuery: `This invoice is ${inr(taxable)} before tax, but ${po.number} has ${inr(left)} left to bill. Please send a corrected invoice, or details of the approved change.`,
            evidence,
          },
        ),
      );
    } else if (over > 0) {
      out.push(pass("within_tolerance", "Within tolerance", `${inr(over)} over the ${inr(left)} left on ${po.number}, inside the ${inr(tolerance)} allowed.${history}`, evidence));
    } else if (over === 0) {
      out.push(pass("amount_exact", "Amount matches the PO", `${inr(taxable)} before tax is exactly what is left on ${po.number}.${history}`, evidence));
    } else {
      out.push(pass("amount_partial", "Part-invoice within the PO", `${inr(taxable)} before tax fits in the ${inr(left)} left on ${po.number}.${history}`, evidence));
    }
  }

  // Matching totals can hide a wrong unit price, so compare those too.
  const priced = lines.filter((l) => l.po && l.unitPrice !== null);
  const evidence = (l: LineCheck): Evidence => ({
    label: `Rate for ${l.po!.description}`,
    source: "invoice",
    given: inr(l.unitPrice!),
    onFile: inr(l.po!.unitPrice),
    matches: !l.priceTooHigh,
    link: orderLink(po),
  });
  for (const l of priced.filter((x) => x.priceTooHigh)) {
    const [price, agreed] = [inr(l.unitPrice!), inr(l.po!.unitPrice)];
    out.push(
      review("unit_price", "Unit price is higher than agreed", `"${l.description}" is billed at ${price} each; ${po.number} agreed ${agreed}.`, {
        vendorQuery: `"${l.description}" is billed at ${price} each, but ${po.number} agreed ${agreed}. Please correct the price or explain the change.`,
        evidence: [evidence(l)],
      }),
    );
  }
  if (priced.length && !priced.some((l) => l.priceTooHigh))
    out.push(pass("unit_price", "Unit prices match the PO", `${priced.length} line${priced.length > 1 ? "s" : ""} compared with ${po.number}.`, priced.map(evidence)));
  const unmatched = lines.filter((l) => !l.po);
  if (unmatched.length)
    out.push({
      code: "line_unmatched",
      status: "note",
      title: "Item not listed on the PO",
      detail: `Could not find on ${po.number}: ${unmatched.map((l) => l.description).join(", ")}.`,
      evidence: unmatched.map((l) => ({ label: "Item", source: "invoice", given: l.description, onFile: null, matches: false, link: orderLink(po) })),
    });
  return out;
}

// ---------------------------------------------------------------- decision

export function decide(findings: Finding[]): { outcome: Outcome; fraud: boolean; explanation: string } {
  const rejects = findings.filter((f) => f.status === "reject");
  const reviews = findings.filter((f) => f.status === "review");
  const fraud = findings.some((f) => f.fraud);
  if (rejects.length)
    return { outcome: "reject", fraud, explanation: `Rejected. ${rejects.map((f) => `${f.title}: ${f.detail}`).join(" ")}` };
  if (reviews.length) {
    const lead = fraud ? "Held for a person to check, with a fraud warning." : "Held for a person to check.";
    return { outcome: "review", fraud, explanation: `${lead} ${reviews.map((f) => `${f.title}: ${f.detail}`).join(" ")}` };
  }
  // Approval needs positive evidence, so an empty or partial set of checks can never approve.
  const passed = new Set(findings.filter((f) => f.status === "pass").map((f) => f.code));
  const need: [string, string[]][] = [
    ["completeness", ["missing_fields"]],
    ["arithmetic", ["arithmetic"]],
    ["vendor", ["vendor_approved"]],
    ["GSTIN", ["gstin_match"]],
    ["duplicate", ["duplicate"]],
    ["purchase order", ["po_match", "po_inferred"]],
    ["amount", ["amount_exact", "amount_partial", "within_tolerance"]],
    ["delivery", ["receipt_ok", "receipt_not_needed"]],
  ];
  const absent = need.filter(([, codes]) => !codes.some((c) => passed.has(c))).map(([name]) => name);
  if (absent.length)
    return { outcome: "review", fraud, explanation: `Held for a person to check. These checks did not complete: ${absent.join(", ")}.` };
  const key = findings.filter((f) => /^(po_|amount_|within_)/.test(f.code) && f.status === "pass");
  return { outcome: "approve", fraud, explanation: `Approved. Every check passed. ${key.map((f) => f.detail).join(" ")}` };
}
