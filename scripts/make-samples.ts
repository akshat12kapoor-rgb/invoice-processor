/**
 * Draws the sample invoices in different vendor layouts and records what is printed on each.
 * "Scans" are pictures of a page: skewed, soft, and with no readable text layer.
 * Draws only the files that are missing, so existing samples stay byte for byte the same. Delete one to redraw it.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { chromium, type Browser } from "playwright";
import type { Extracted } from "../lib/types";

type Sample = {
  file: string;
  layout: "modern" | "classic" | "plain";
  scan?: boolean;
  address: string;
  expect: { outcome: string; code?: string };
  data: Extracted;
};

const base = { currency: "INR", taxIncludedInPrices: false };
const samples: Sample[] = [
  {
    file: "1-happy-path", layout: "modern", address: "Plot 14, MIDC Bhosari, Pune 411026", expect: { outcome: "approve" },
    data: {
      ...base, vendorName: "Sahyadri Packaging Pvt Ltd", vendorGstin: "27AAAAS1111A1Z1", invoiceNumber: "SPL-26-0893", invoiceDate: "2026-12-18", poReference: "PO-2026-1041",
      lines: [
        { description: "Corrugated boxes 5-ply", quantity: 1200, unitPrice: 45, amount: 54000 },
        { description: "Printed BOPP tape rolls", quantity: 300, unitPrice: 100, amount: 30000 },
      ],
      taxableAmount: 84000, taxRatePercent: 18, taxAmount: 15120, total: 99120,
    },
  },
  {
    file: "2-split-po-overrun", layout: "classic", address: "88 Transport Nagar, Bengaluru 560022", expect: { outcome: "review", code: "over_po" },
    data: {
      ...base, vendorName: "Kaveri Freight Lines", vendorGstin: "29AAAAK2222B1Z2", invoiceNumber: "KFL-2612-044", invoiceDate: "2026-12-22", poReference: "PO-2026-1038",
      lines: [{ description: "Mumbai to Pune freight trip", quantity: 6, unitPrice: 12500, amount: 75000 }],
      taxableAmount: 75000, taxRatePercent: 5, taxAmount: 3750, total: 78750,
    },
  },
  {
    file: "3-duplicate-rescanned", layout: "plain", scan: true, address: "5th Floor, Sakar Plaza, Ahmedabad 380009", expect: { outcome: "reject", code: "duplicate_number" },
    data: {
      ...base, vendorName: "Orbit Facility Services", vendorGstin: "24AAAAO5555E1Z5", invoiceNumber: "OFS-2026-117", invoiceDate: "2026-12-01", poReference: "PO-2026-1035",
      lines: [{ description: "Housekeeping services, November", quantity: 1, unitPrice: 45000, amount: 45000 }],
      taxableAmount: 45000, taxRatePercent: 18, taxAmount: 8100, total: 53100,
    },
  },
  {
    file: "4-no-po-two-matches", layout: "modern", address: "Cyber Heights, Hyderabad 500081", expect: { outcome: "review", code: "po_ambiguous" },
    data: {
      ...base, vendorName: "Nimbus Hosting Services", vendorGstin: "36AAAAN3333C1Z3", invoiceNumber: "NHS-10482", invoiceDate: "2026-12-20", poReference: null,
      lines: [{ description: "Cloud hosting, October to December", quantity: 3, unitPrice: 20000, amount: 60000 }],
      taxableAmount: 60000, taxRatePercent: 18, taxAmount: 10800, total: 70800,
    },
  },
  {
    file: "5-scan-totals-wrong", layout: "classic", scan: true, address: "12 Laxmi Industrial Estate, Mumbai 400053", expect: { outcome: "review", code: "arithmetic" },
    data: {
      ...base, vendorName: "Deccan Print Works", vendorGstin: "27AAAAD4444D1Z4", invoiceNumber: "DPW/26-27/318", invoiceDate: "2026-12-19", poReference: "PO-2026-1049",
      lines: [
        { description: "Product brochures A4 colour", quantity: 5000, unitPrice: 8, amount: 40000 },
        { description: "Store posters A2", quantity: 500, unitPrice: 40, amount: 20000 },
      ],
      // The vendor's own mistake: the lines come to 60,000.
      taxableAmount: 66000, taxRatePercent: 18, taxAmount: 11880, total: 77880,
    },
  },
  {
    file: "6-short-delivery", layout: "modern", address: "Plot 14, MIDC Bhosari, Pune 411026", expect: { outcome: "review", code: "receipt_short" },
    data: {
      ...base, vendorName: "Sahyadri Packaging Pvt Ltd", vendorGstin: "27AAAAS1111A1Z1", invoiceNumber: "SPL-26-0921", invoiceDate: "2026-12-23", poReference: "PO-2026-1063",
      lines: [{ description: "Printed gift boxes, medium", quantity: 1000, unitPrice: 32, amount: 32000 }],
      taxableAmount: 32000, taxRatePercent: 18, taxAmount: 5760, total: 37760,
    },
  },
  // Both are correct. Only the address they are emailed from decides what happens.
  {
    file: "7-email-before-update", layout: "classic", address: "Sector C, Govindpura, Bhopal 462023", expect: { outcome: "approve" },
    data: {
      ...base, vendorName: "Vindhya Safety Supplies", vendorGstin: "23AAAAV7777G1Z7", invoiceNumber: "VSS/26/1187", invoiceDate: "2026-12-21", poReference: "PO-2026-1071",
      lines: [{ description: "Safety helmet, ventilated", quantity: 150, unitPrice: 420, amount: 63000 }],
      taxableAmount: 63000, taxRatePercent: 18, taxAmount: 11340, total: 74340,
    },
  },
  {
    file: "8-email-after-update", layout: "classic", address: "Sector C, Govindpura, Bhopal 462023", expect: { outcome: "approve" },
    data: {
      ...base, vendorName: "Vindhya Safety Supplies", vendorGstin: "23AAAAV7777G1Z7", invoiceNumber: "VSS/26/1194", invoiceDate: "2026-12-24", poReference: "PO-2026-1072",
      lines: [{ description: "Nitrile work gloves, pair", quantity: 800, unitPrice: 55, amount: 44000 }],
      taxableAmount: 44000, taxRatePercent: 18, taxAmount: 7920, total: 51920,
    },
  },
];

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2 });
const looks = {
  modern: "body{font-family:Helvetica,Arial}h1{color:#0f766e;font-size:30px;margin:0}th{background:#0f766e;color:#fff}td{border-bottom:1px solid #ddd}",
  classic: "body{font-family:Georgia,serif}h1{text-align:center;font-size:26px;border-bottom:3px double #000;padding-bottom:10px}th,td{border:1px solid #000}",
  plain: "body{font-family:'Courier New',monospace;font-size:14px}h1{font-size:20px}th{border-top:1px dashed #000;border-bottom:1px dashed #000}",
};

function html({ layout, address, data: d, scan }: Sample) {
  const [y, m, day] = d.invoiceDate!.split("-");
  // The buyer is in Maharashtra (state code 27): vendors there split tax into CGST and SGST, others charge IGST.
  const local = d.vendorGstin!.startsWith("27");
  const half = d.taxRatePercent! / 2;
  const tax = local
    ? `<p>CGST @ ${half}%: ${money(d.taxAmount! / 2)}</p><p>SGST @ ${half}%: ${money(d.taxAmount! / 2)}</p>`
    : `<p>IGST @ ${d.taxRatePercent}%: ${money(d.taxAmount!)}</p>`;
  const rows = d.lines
    .map((l) => `<tr><td>${l.description}</td><td class="n">${l.quantity}</td><td class="n">${money(l.unitPrice!)}</td><td class="n">${money(l.amount!)}</td></tr>`)
    .join("");
  const page = `<h1>${d.vendorName}</h1><p>${address}<br>GSTIN: ${d.vendorGstin}</p><h2>TAX INVOICE</h2>
    <div class="meta"><div>Bill to<br><b>Meridian Foods Pvt Ltd</b><br>Andheri East, Mumbai 400069<br>GSTIN: 27AAAAM9999M1Z9</div>
    <div>Invoice no: <b>${d.invoiceNumber}</b><br>Date: ${day}/${m}/${y}${d.poReference ? `<br>Your order: ${d.poReference}` : ""}</div></div>
    <table><tr><th>Description</th><th class="n">Qty</th><th class="n">Rate (₹)</th><th class="n">Amount (₹)</th></tr>${rows}</table>
    <div class="sum"><p>Taxable value: ${money(d.taxableAmount!)}</p>${tax}<p><b>Total payable: ₹ ${money(d.total!)}</b></p></div>
    <p class="foot">Payment due in 30 days. This is a made-up invoice for a demonstration.</p>`;
  return `<meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;color:#111;background:#fff}.page{width:794px;height:1120px;padding:64px}
    h2{font-size:16px;letter-spacing:2px}.meta{display:flex;justify-content:space-between;margin:24px 0;line-height:1.6}
    table{width:100%;border-collapse:collapse}th,td{padding:10px;text-align:left}.n{text-align:right}.sum{text-align:right;margin-top:24px}.foot{margin-top:48px;font-size:12px}
    ${looks[layout]}${scan ? "body{background:#d9d6cf}.page{background:#f4f1e8;transform:rotate(1.4deg) scale(.96);filter:contrast(.85) blur(.45px)}" : ""}</style><div class="page">${page}</div>`;
}

async function render(browser: Browser, s: Sample): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.6 });
  try {
    await page.setContent(html(s));
    if (!s.scan) return await page.pdf({ format: "A4", printBackground: true });
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(await page.screenshot({ type: "jpeg", quality: 55 }));
    doc.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
    return Buffer.from(await doc.save());
  } finally {
    await page.close();
  }
}

async function main() {
  await mkdir("public/samples", { recursive: true });
  const browser = await chromium.launch();
  const expected: Record<string, unknown> = {};
  for (const s of samples) {
    const target = `public/samples/${s.file}.pdf`;
    const kept = existsSync(target);
    const pdf = kept ? await readFile(target) : await render(browser, s);
    if (!kept) await writeFile(target, pdf);
    expected[createHash("sha256").update(pdf).digest("hex")] = { file: s.file, expect: s.expect, extracted: s.data };
    console.log(`${s.file}.pdf  ${Math.round(pdf.length / 1024)} KB${kept ? "  (kept)" : ""}`);
  }
  await browser.close();
  await writeFile("tests/expected.json", JSON.stringify(expected, null, 2) + "\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
