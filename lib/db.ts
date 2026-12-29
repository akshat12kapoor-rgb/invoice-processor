import { Pool, types, type PoolClient } from "pg";
import type { Extracted, Finding, Outcome, PoCandidate, PriorInvoice, PurchaseOrder, StageId, Vendor } from "./types";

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

export const SCHEMA = `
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
);`;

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
  return (await db.query("select * from vendors order by name")).rows;
}

export async function getPos(db: Db = pool()): Promise<PurchaseOrder[]> {
  const { rows } = await db.query(
    `select p.number, p.vendor_id as "vendorId", p.description, p.amount, p.status, p.lines,
            coalesce(sum(r.taxable) filter (where r.final_status = 'approved'), 0) as billed
     from pos p left join runs r on r.po_number = p.number
     group by p.number order by p.number`,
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

/** A run whose server stopped mid-way would otherwise look busy forever. */
export const expireStuckRuns = () =>
  pool().query(
    `update runs set status = 'failed', error = 'Processing stopped unexpectedly. Retry to run it again.', finished_at = now()
     where status in ('queued','running') and coalesce(started_at, created_at) < now() - interval '5 minutes'`,
  );
