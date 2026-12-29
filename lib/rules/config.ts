/** Every threshold the decision depends on, in one place. Amounts are in rupees. */
export const RULES = {
  currency: "INR",
  /** Allowed overrun on a PO: the smaller of these two, applied once to the PO's cumulative total. */
  poTolerancePercent: 2,
  poToleranceMax: 1000,
  /** Unit price may exceed the PO price by this much. */
  unitPriceTolerancePercent: 2,
  /** Rounding allowed when checking an invoice's own arithmetic. */
  roundingTolerance: 1,
  /** Same vendor and amount within this many days is a possible duplicate. */
  nearDuplicateDays: 10,
  /** Inferring a PO when the invoice does not quote one (scores are 0-100). */
  poMinScore: 60,
  poMinLead: 15,
} as const;
