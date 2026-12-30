import { Pool, types, type PoolClient } from "pg";
import type { BilledLine, Extracted, Finding, Outcome, PoCandidate, PriorInvoice, PurchaseOrder, RecordChange, Snapshot, StageId, Vendor } from "./types";

types.setTypeParser(1700, parseFloat); // numeric
types.setTypeParser(1082, (v) => v); // date stays "YYYY-MM-DD"

// Reused across hot reloads in development.
const g = globalThis as unknown as { pool?: Pool };
export function pool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  return (g.pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
}

export type Db = Pool | PoolClient;

export async function transaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("begin");
    const result = await fn(c);
    await c.query("commit");
    return result;
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

/**
 * Anything that approves an invoice takes this lock first, so two invoices can never
 * spend the same PO balance or both pass the duplicate check. Decisions take milliseconds.
 */
export const lockDecisions = (c: PoolClient) => c.query("select pg_advisory_xact_lock(4201)");

const SCHEMA = `
create table if not exists vendors (
  id text primary key, name text not null, gstin text not null unique,
  email text not null, status text not null check (status in ('approved','pending'))
);
create table if not exists pos (
  number text primary key, vendor_id text not null references vendors(id),
  description text not null, amount numeric(14,2) not null,
  status text not null check (status in ('open','closed')), lines jsonb not null
);
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('upload','email','seed')),
  filename text not null, file_hash text not null, storage_key text,
  sender text, email_id text, attachment_id text,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  outcome text check (outcome in ('approve','review','reject')),
  final_status text check (final_status in ('approved','review','rejected')),
  fraud boolean not null default false,
  extracted jsonb, findings jsonb, candidates jsonb, explanation text,
  vendor_id text references vendors(id), po_number text references pos(number),
  duplicate_of uuid references runs(id) on delete set null,
  taxable numeric(14,2), review_note text, reply jsonb, error text,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz,
  unique (email_id, attachment_id)
);
create index if not exists runs_created on runs (created_at desc);
create table if not exists run_events (
  run_id uuid not null references runs(id) on delete cascade,
  stage text not null, status text not null check (status in ('running','pass','flag','fail','skipped')),
  summary text not null default '', data jsonb,
  started_at timestamptz not null default now(), finished_at timestamptz,
  primary key (run_id, stage)
);
create table if not exists inbound_log (
  id bigint generated always as identity primary key,
  email_id text not null unique, sender text not null, subject text, note text not null,
  created_at timestamptz not null default now()
);

-- Version 2: editable records, goods receipts and saved evidence. Only ever adds to version 1.
alter table vendors add column if not exists version int not null default 1;
alter table vendors add column if not exists updated_at timestamptz not null default now();
create unique index if not exists vendors_email on vendors (lower(email));
alter table pos add column if not exists version int not null default 1;
alter table pos add column if not exists updated_at timestamptz not null default now();
alter table pos add column if not exists receipt_needed boolean not null default true;
update pos set lines = (select jsonb_agg(jsonb_build_object('id', 'l' || n) || l order by n) from jsonb_array_elements(lines) with ordinality as x(l, n))
  where exists (select 1 from jsonb_array_elements(lines) l where not l ? 'id');
create table if not exists receipts (
  id uuid primary key default gen_random_uuid(),
  po_number text not null references pos(number),
  received_on date not null, reference text not null, lines jsonb not null,
  version int not null default 1, created_at timestamptz not null default now()
);
create index if not exists receipts_po on receipts (po_number);
create table if not exists record_changes (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('vendor','order','receipt')),
  record_id text not null, label text not null,
  action text not null check (action in ('added','edited','deleted')),
  changes jsonb not null, reason text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists record_changes_record on record_changes (kind, record_id);
alter table runs add column if not exists records jsonb;
alter table runs add column if not exists billed_lines jsonb;
alter table runs add column if not exists review jsonb;

-- Version 3: emails that were not taken in stay on the dashboard until someone deals with them.
alter table inbound_log add column if not exists handled_at timestamptz;`;

const SCHEMA_VERSION = 3;

/** Brings the database up to date. Safe to repeat, and does nothing once it is current. */
export async function migrate(): Promise<void> {
  const known = await pool().query("select to_regclass('schema_version') is not null as found");
  if (known.rows[0].found) {
    const { rows } = await pool().query("select version from schema_version");
    if (rows[0]?.version >= SCHEMA_VERSION) return;
  }
  await transaction(async (c) => {
    await lockDecisions(c); // also stops two servers starting at once from updating together
    await c.query(SCHEMA);
    await c.query("create table if not exists schema_version (only_row boolean primary key default true check (only_row), version int not null)");
    await c.query("insert into schema_version (version) values ($1) on conflict (only_row) do update set version = excluded.version", [SCHEMA_VERSION]);
  });
}

export type Reply = {
  kind: "confirmation" | "query" | "rejection";
  to: string;
  subject: string;
  body: string;
  status: "draft" | "sending" | "sent" | "failed";
  deliveredTo?: string;
  sentAt?: string;
  error?: string;
};

export type RunRow = {
  id: string;
  source: "upload" | "email" | "seed";
  filename: string;
  file_hash: string;
  storage_key: string | null;
  sender: string | null;
  status: "queued" | "running" | "done" | "failed";
  outcome: Outcome | null;
  final_status: "approved" | "review" | "rejected" | null;
  fraud: boolean;
  extracted: Extracted | null;
  findings: Finding[] | null;
  candidates: PoCandidate[] | null;
  explanation: string | null;
  vendor_id: string | null;
  po_number: string | null;
  duplicate_of: string | null;
  taxable: number | null;
  review_note: string | null;
  /** The record values the decision was based on. Null for history loaded with the demo. */
  records: Snapshot | null;
  billed_lines: BilledLine[] | null;
  /** A person's decision, with the values they saw at the time. */
  review: { decision: "approve" | "reject"; at: string; records: Snapshot | null } | null;
  reply: Reply | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export type EventRow = {
  stage: StageId;
  status: "running" | "pass" | "flag" | "fail" | "skipped";
  summary: string;
  data: unknown;
  started_at: string;
  finished_at: string | null;
};

export async function getRun(id: string, db: Db = pool()): Promise<RunRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await db.query("select * from runs where id = $1", [id])).rows[0] ?? null;
}

export async function getVendors(db: Db = pool()): Promise<Vendor[]> {
  const { rows } = await db.query(
    `select v.id, v.name, v.gstin, v.email, v.status, v.version,
            max(h.created_at) filter (where h.changes @> '[{"field":"Email on file"}]') as "emailChangedAt",
            max(h.created_at) filter (where h.changes @> '[{"field":"GSTIN"}]') as "gstinChangedAt"
     from vendors v left join record_changes h on h.kind = 'vendor' and h.record_id = v.id and h.action = 'edited'
     group by v.id order by v.name`,
  );
  return rows;
}

export async function getPos(db: Db = pool()): Promise<PurchaseOrder[]> {
  const { rows } = await db.query(
    // An approved invoice with no saved quantities counts as unknown, never as zero.
    `select p.number, p.vendor_id as "vendorId", p.description, p.amount, p.status, p.lines, p.receipt_needed as "receiptNeeded", p.version,
            coalesce((select sum(r.taxable) from runs r where r.po_number = p.number and r.final_status = 'approved'), 0) as billed,
            coalesce((select jsonb_agg(l) from runs r, jsonb_array_elements(
                coalesce(r.billed_lines, '[{"lineId":null,"description":"items on an earlier invoice","quantity":null}]')) l
              where r.po_number = p.number and r.final_status = 'approved'), '[]') as "billedLines",
            coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'receivedOn', c.received_on, 'reference', c.reference, 'lines', c.lines, 'version', c.version)
                order by c.received_on, c.created_at) from receipts c where c.po_number = p.number), '[]') as receipts
     from pos p order by p.number`,
  );
  return rows;
}

/** Approved and in-review invoices, oldest first so a duplicate links to the original. */
export async function getPrior(exceptRunId: string, db: Db = pool()): Promise<PriorInvoice[]> {
  const { rows } = await db.query(
    `select id as "runId", file_hash as "fileHash", vendor_id as "vendorId",
            extracted->>'invoiceNumber' as "invoiceNumber", extracted->>'invoiceDate' as "invoiceDate",
            (extracted->>'total')::numeric as total
     from runs where id <> $1 and status = 'done' and final_status in ('approved','review') order by created_at`,
    [exceptRunId],
  );
  return rows;
}

export async function getChanges(db: Db = pool()): Promise<RecordChange[]> {
  const { rows } = await db.query(
    `select id::int, kind, record_id as "recordId", label, action, changes, reason, created_at as at from record_changes order by record_changes.id desc limit 300`,
  );
  return rows;
}

/** A run whose server stopped mid-way would otherwise look busy forever. */
export const expireStuckRuns = () =>
  pool().query(
    `update runs set status = 'failed', error = 'Processing stopped unexpectedly. Retry to run it again.', finished_at = now()
     where status in ('queued','running') and coalesce(started_at, created_at) < now() - interval '5 minutes'`,
  );
