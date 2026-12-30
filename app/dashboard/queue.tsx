import Link from "next/link";
import { SortMenu } from "@/components/controls";
import { Badge, Card, CardTitle, Empty, linkLook, money, Table, waited } from "@/components/ui";
import { whyHeld, type Row } from "./figures";

const age = (r: Row) => Date.parse(r.created_at);
const size = (r: Row) => r.total ?? 0;
const SORTS: Record<string, { label: string; compare: (a: Row, b: Row) => number }> = {
  oldest: { label: "Oldest first", compare: (a, b) => age(a) - age(b) },
  newest: { label: "Newest first", compare: (a, b) => age(b) - age(a) },
  largest: { label: "Largest amount", compare: (a, b) => size(b) - size(a) || age(a) - age(b) },
  smallest: { label: "Smallest amount", compare: (a, b) => size(a) - size(b) || age(a) - age(b) },
};

export const rowName = (r: Row) => r.vendor ?? r.filename;
export const rowNumber = (r: Row) => r.invoice_number ?? "No number read";
/** The link covers its whole row, so there is a large area to press. */
export const RowLink = ({ row, whole }: { row: Row; whole?: boolean }) => (
  <Link href={`/runs/${row.id}`} className={`font-semibold ${linkLook} ${whole ? "after:absolute after:inset-0" : ""}`}>
    {rowName(row)}
    <span className="sr-only">, {rowNumber(row)}</span>
  </Link>
);

/** Everything a person has to deal with. It is never cut short. */
export function Queue({ rows, sort, setSort }: { rows: Row[]; sort: string | null; setSort: (sort: string) => void }) {
  const by = sort && sort in SORTS ? sort : "oldest";
  const Why = ({ row }: { row: Row }) => {
    const [title, detail] = whyHeld(row);
    return (
      <>
        <span className="line-clamp-1 font-medium">{title}</span>
        <span className="line-clamp-1 text-muted">{detail}</span>
      </>
    );
  };
  return (
    <Card>
      <CardTitle
        aside={
          rows.length > 1 && (
            <SortMenu
              of="the review queue"
              value={by}
              label={SORTS[by].label}
              options={Object.entries(SORTS).map(([value, s]) => ({ value, label: s.label }))}
              onChange={(v) => setSort(v === "oldest" ? "" : v)}
            />
          )
        }
      >
        Review queue
      </CardTitle>
      {rows.length ? (
        <Table
          caption="Invoices waiting for a person"
          rows={rows.toSorted(SORTS[by].compare)}
          rowKey={(r) => r.id}
          card={(r) => (
            <div className="grid gap-1">
              <div className="flex justify-between gap-4">
                <RowLink row={r} whole />
                <span className="font-semibold tabular-nums">{money(r.total)}</span>
              </div>
              <div className="min-w-0">
                <Why row={r} />
              </div>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span className="text-muted">
                  {rowNumber(r)}, waiting {waited(r.created_at)}
                </span>
                <Badge run={r} />
              </div>
            </div>
          )}
          columns={[
            { head: "Vendor", cell: (r) => <><RowLink row={r} whole /><span className="block text-muted">{rowNumber(r)}</span></> },
            { head: "Why it is held", cell: (r) => <div className="max-w-xl"><Why row={r} /></div> },
            { head: "Waiting", cell: (r) => <span className="whitespace-nowrap">{waited(r.created_at)}</span> },
            { head: "Status", cell: (r) => <Badge run={r} /> },
            { head: "Total", right: true, cell: (r) => <span className="font-semibold">{money(r.total)}</span> },
          ]}
        />
      ) : (
        <Empty>Nothing is waiting for a person.</Empty>
      )}
    </Card>
  );
}
