import Link from "next/link";
import { ShowMore, SortMenu } from "@/components/controls";
import { inputLook } from "@/components/editor";
import { Badge, Button, Card, CardTitle, Empty, linkLook, money, shortDay, Table, when, type Column } from "@/components/ui";
import { active, LIMIT, waiting, type Row } from "./figures";
import { rowName, RowLink, rowNumber } from "./queue";

const STEP = 10;
const STATUS: Record<string, { label: string; test: (r: Row) => boolean }> = {
  review: { label: "Needs review", test: waiting },
  approved: { label: "Approved", test: (r) => r.final_status === "approved" },
  rejected: { label: "Rejected", test: (r) => r.final_status === "rejected" },
  active: { label: "Processing", test: active },
};
const SOURCE: Record<string, string> = { upload: "Upload", email: "Email", seed: "History" };
const REPLY: Record<string, string> = { draft: "Draft ready", sending: "Sending", sent: "Sent", failed: "Not sent" };
const statusOrder = (r: Row) => (active(r) ? 0 : waiting(r) ? 1 : r.final_status === "approved" ? 2 : 3);

const COLUMNS: Column<Row>[] = [
  { head: "Invoice", sort: (r) => rowName(r).toLowerCase(), cell: (r) => <><RowLink row={r} /><span className="block text-muted">{rowNumber(r)}</span></> },
  { head: "Received", sort: (r) => Date.parse(r.created_at), cell: (r) => <span className="whitespace-nowrap">{when(r.created_at)}</span> },
  { head: "Source", sort: (r) => SOURCE[r.source], cell: (r) => SOURCE[r.source] },
  { head: "Order", sort: (r) => r.po_number ?? "", cell: (r) => (r.po_number ? <Link href={`/records/orders/${encodeURIComponent(r.po_number)}`} className={`whitespace-nowrap ${linkLook}`}>{r.po_number}</Link> : "—") },
  { head: "Total", right: true, sort: (r) => r.total ?? -1, cell: (r) => money(r.total) },
  { head: "Status", sort: statusOrder, cell: (r) => <Badge run={r} /> },
  { head: "Reply", cell: (r) => <span className="whitespace-nowrap">{r.reply_status ? REPLY[r.reply_status] : "—"}</span> },
];
/** What each way of sorting is called. "-" in front means largest, latest or last letter first. */
const SORTS: Record<string, string> = {
  "-Received": "Newest first",
  Received: "Oldest first",
  "-Total": "Largest amount",
  Total: "Smallest amount",
  Invoice: "Vendor, A to Z",
  "-Invoice": "Vendor, Z to A",
  Status: "Status, waiting first",
  "-Status": "Status, waiting last",
  Order: "Order, A to Z",
  "-Order": "Order, Z to A",
  Source: "Source, A to Z",
  "-Source": "Source, Z to A",
};
const IN_MENU = ["-Received", "Received", "-Total", "Total", "Invoice", "Status"];

/** Every invoice, ten at a time. What is searched, filtered and sorted is in the page address. */
export function Invoices({ rows, address, setAddress }: { rows: Row[]; address: URLSearchParams; setAddress: (change: Record<string, string>) => void }) {
  const search = address.get("q") ?? "";
  const status = STATUS[address.get("status") ?? ""] ? address.get("status")! : "";
  const source = SOURCE[address.get("source") ?? ""] ? address.get("source")! : "";
  const fraud = address.get("fraud") === "1";
  const sort = SORTS[address.get("sort") ?? ""] ? address.get("sort")! : "-Received";
  const [by, down] = [sort.replace("-", ""), sort.startsWith("-")];
  /** Any change to what is listed goes back to the first ten. */
  const set = (change: Record<string, string>) => setAddress({ show: "", ...change });
  const setSort = (next: string) => set({ sort: next === "-Received" ? "" : next });

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (r: Row) => [r.vendor, r.filename, r.invoice_number, r.po_number, r.sender, r.total, money(r.total)].join(" ").toLowerCase();
  const value = COLUMNS.find((c) => c.head === by)!.sort!;
  const found = rows
    .filter((r) => (!status || STATUS[status].test(r)) && (!source || r.source === source) && (!fraud || r.fraud) && words.every((w) => text(r).includes(w)))
    .toSorted((a, b) => {
      const [x, y] = [value(a), value(b)];
      return (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
    });
  const filtered = Boolean(words.length || status || source || fraud);
  const all = address.get("show") === "all";
  const shown = Math.min(found.length, all ? found.length : Math.max(STEP, Number(address.get("show")) || 0));

  return (
    <Card>
      <CardTitle
        aside={
          <p role="status" className="text-muted">
            {filtered ? `${found.length} of ${rows.length}` : rows.length} invoices{rows.length >= LIMIT && `, the latest ${LIMIT}`}
          </p>
        }
      >
        All invoices
      </CardTitle>
      <div className="grid gap-3 border-b border-line px-4 py-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_10rem_10rem_auto_auto]">
        <input type="search" aria-label="Search invoices" placeholder="Search vendor, invoice, order or amount" value={search} onChange={(e) => set({ q: e.target.value })} className={`sm:max-xl:col-span-2 ${inputLook}`} />
        <select aria-label="Status" value={status} onChange={(e) => set({ status: e.target.value })} className={inputLook}>
          <option value="">Any status</option>
          {Object.entries(STATUS).map(([k, s]) => (
            <option key={k} value={k}>
              {s.label}
            </option>
          ))}
        </select>
        <select aria-label="Source" value={source} onChange={(e) => set({ source: e.target.value })} className={inputLook}>
          <option value="">Any source</option>
          {Object.entries(SOURCE).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 whitespace-nowrap">
          <input type="checkbox" checked={fraud} onChange={(e) => set({ fraud: e.target.checked ? "1" : "" })} className="size-5 accent-info" />
          Fraud warnings only
        </label>
        <SortMenu
          of="all invoices"
          value={sort}
          label={SORTS[sort]}
          options={(IN_MENU.includes(sort) ? IN_MENU : [...IN_MENU, sort]).map((v) => ({ value: v, label: SORTS[v] }))}
          onChange={setSort}
        />
      </div>
      {found.length > 0 ? (
        <Table
          caption="All invoices"
          columns={COLUMNS}
          rows={found.slice(0, shown)}
          rowKey={(r) => r.id}
          sort={{ by, down }}
          onSort={(head) => setSort(by === head ? (down ? head : `-${head}`) : head === "Received" || head === "Total" ? `-${head}` : head)}
          card={(r) => (
            <div className="grid gap-1">
              <div className="flex justify-between gap-4">
                <RowLink row={r} whole />
                <span className="font-semibold tabular-nums">{money(r.total)}</span>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span className="text-muted">
                  {rowNumber(r)}, {shortDay(r.created_at)}
                </span>
                <Badge run={r} />
              </div>
            </div>
          )}
        />
      ) : (
        <Empty>
          <p>{filtered ? "No invoices match these filters." : "No invoices yet. Process one to see it here."}</p>
          {filtered && (
            <Button tone="quiet" className="mt-4" onClick={() => set({ q: "", status: "", source: "", fraud: "" })}>
              Clear filters
            </Button>
          )}
        </Empty>
      )}
      <ShowMore shown={shown} total={found.length} step={STEP} onChange={(n) => setAddress({ show: n >= found.length ? "all" : n > STEP ? String(n) : "" })} />
    </Card>
  );
}
