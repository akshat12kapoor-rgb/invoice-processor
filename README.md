# Invoice processing: from PDF to decision

Takes a vendor invoice by upload or email, checks it against purchase orders, and approves it, rejects it or holds it for a person. Every step and reason is visible.

**Live:** https://invoice-processor-opal.vercel.app (anyone can view; processing needs the passcode)

**AI reads the invoice. Fixed rules make the decision.** The same reading against the same records always gets the same answer, and every answer can be explained.

## How it works

```mermaid
flowchart LR
  U[Upload] --> I[Intake]
  E[Email] --> I
  I --> R[Read invoice<br>AI] --> C[Check<br>completeness] --> V[Verify<br>vendor] --> D[Check<br>duplicates] --> P[Match<br>PO] --> A[Compare<br>amounts] --> G[Check<br>delivery] --> X{Decide}
  X -->|all checks pass| OK[Approve]
  X -->|anything unclear| H[Person reviews]
  X -->|duplicate| NO[Reject]
```

| Finding | Outcome |
|---|---|
| Same file, or same vendor and invoice number (however it is written) | Reject |
| GSTIN or sender does not match the vendor | Review, with a fraud warning and no reply |
| Vendor unknown or not approved | Review |
| Same vendor and amount within 10 days, different number | Review: it may be a genuine instalment |
| Missing details, wrong currency, or numbers that do not add up | Review, with a question drafted to the vendor |
| No PO, a closed PO, or two that fit equally well | Review |
| More than the PO has left, or a unit price above the agreed one | Review |
| More billed than received, no delivery recorded, or an item that cannot be tied to the order | Review. Orders for services skip this. |
| The AI cannot read it | Review. Never approved. |
| Every check passes | Approve |

Thresholds are in `lib/rules/config.ts`, and shown under **Records → Rules**.

## Records and evidence

- **Records** holds the vendors, purchase orders and deliveries every invoice is checked against. Editing needs the passcode and a reason.
- **Risky edits must be confirmed**, such as a new vendor email or GSTIN, or a PO cut below what is already billed. Records that invoices depend on cannot be deleted.
- **Change history** shows the old value, new value, reason and time of every edit.
- **Every invoice shows its evidence:** what it said, what was on file, whether they agree, and a link to the record.
- **Past decisions never change.** Each one keeps a copy of the record values it used, and says if a record was edited since.

## Demo order

Press **Reset demo data** at the bottom of any Records page first. It undoes every edit as well. Otherwise a repeated invoice is, correctly, rejected as a duplicate.

| Sample | What it shows |
|---|---|
| 1. Clean invoice | Happy path: approved with no one involved |
| 2. Third bill on one PO | Each invoice looks fine alone. Together they exceed the order. |
| 3. Same bill, sent again | A scan with its number written differently, so neither the file nor the text matches the original |
| 4. No PO quoted | Two orders score the same, so it asks instead of guessing |
| 5. Totals do not add up | The inflated subtotal still fits the PO, so only the arithmetic check catches it |
| 6. Billed more than arrived | Two part deliveries add up to 800 of the 1,000 billed |

By email: send sample 1 from the demo vendor's address and it is approved and confirmed. Send sample 2 from the same address and it is flagged, because the sender is not that vendor.

**What the sender check does.** This needs two mailboxes. Samples 7 and 8 are both correct bills from Vindhya Safety Supplies.

1. Email sample 7 from Sahyadri's address. It is held only because of the sender, and the reason names both vendors.
2. Under Records, change Vindhya's email on file to your second mailbox. Give a reason and confirm the warning.
3. Email sample 8 from the second mailbox. It is approved, with a note that the email on file changed recently.
4. Reopen sample 7. It is still held, still shows the old address, and says the record was edited since.

## Design choices

- **The AI copies what is printed and is told never to correct it.** Otherwise it could hide a vendor's mistake.
- **If the numbers clash, it reads the page again, but is not told why.** Telling it would invite it to make them fit.
- **Tolerance is 2% or ₹1,000, whichever is smaller, once per PO.** Granting it per invoice would let split bills creep over.
- **The decision is re-checked under a lock,** so two invoices arriving together cannot spend the same balance.
- **Only approvals are confirmed automatically.** A person sends questions and rejections, and suspicious senders get no reply.

## Assumptions and limits

- One Indian buyer, in rupees. PO amounts exclude GST.
- The history shows what changed, why and when, but not who: everyone shares one passcode. Reasons are public.
- Correcting a record does not re-check invoices already held. A person decides those.
- All companies, GSTINs and orders are made up. Do not upload real invoices: free AI plans may use them for training.
- A matching sender address supports an invoice but does not prove it is genuine, because addresses can be faked.

**Next:** a check for changed bank details, and a read-only MCP server so an assistant can answer "which invoices need review, and why?"

## Run it

Needs Node 24 and Docker.

```bash
npm install
docker run -d --name invoice-processor-db -e POSTGRES_PASSWORD=local -e POSTGRES_DB=invoices -p 127.0.0.1:5433:5432 postgres:17-alpine
docker exec invoice-processor-db createdb -U postgres invoices_test
cp .env.example .env.local   # DATABASE_URL=postgres://postgres:local@127.0.0.1:5433/invoices, plus your keys
npm run db:reset
npm run dev
```

| Command | Purpose |
|---|---|
| `npm test` | Rules and pipeline, including two invoices racing for one PO. Uses no AI. |
| `npm run eval -- 3` | Reads every sample with the real AI three times and compares it with what is printed |
| `npm run samples` | Redraws the sample invoices |
| `npm run db:migrate` | Updates the tables without touching the data. Also runs when the server starts. |
| `npm run db:reset` | Creates the tables and restores the starting data. **Erases all runs.** |
