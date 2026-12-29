"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

// ---------------------------------------------------------------- formatting

export const money = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export const day = (date: string) => new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** How long something has been waiting, in words. */
export function waited(since: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

export const took = (from: string | null, to: string | null) => {
  if (!from) return "";
  const ms = Math.max(0, (to ? Date.parse(to) : Date.now()) - Date.parse(from));
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
};

// ---------------------------------------------------------------- data

let askPasscode: () => Promise<boolean> = async () => false;

/** Opens the passcode box if this visitor has not entered it yet. Resolves to whether they may go on. */
export async function requirePasscode(): Promise<boolean> {
  const { allowed } = await api<{ allowed: boolean }>("/api/session");
  return allowed || askPasscode();
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly body: { fields?: Record<string, string>; warnings?: { code: string; text: string }[] },
  ) {
    super(message);
  }
}

/** Calls the API. If a passcode is needed, asks for it once and tries again. */
export async function api<T = { ok: true }>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && body.needsPasscode && (await askPasscode())) return api(url, init);
  if (!res.ok) throw new ApiError(body.error || "Something went wrong. Please try again.", body);
  return body;
}

export const post = <T = { ok: true }>(url: string, body: unknown) =>
  api<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Keeps a screen up to date by asking again every `every(data)` ms. Pauses while the tab is hidden. */
export function useLive<T>(url: string, every: (data: T | null) => number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const interval = useRef(every);
  const latest = useRef<T | null>(null);
  useEffect(() => {
    interval.current = every;
  });

  const load = useCallback(async () => {
    try {
      const next = await api<T>(url);
      latest.current = next;
      setData(next);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load");
    }
  }, [url]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (!document.hidden) await load();
      if (!stopped) timer = setTimeout(tick, interval.current(latest.current));
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [load]);

  return { data, error, reload: load };
}

// ---------------------------------------------------------------- building blocks

export type RunState = { status: string; final_status: string | null; fraud?: boolean };

export function Badge({ run }: { run: RunState }) {
  const [label, tone] =
    run.status === "queued" || run.status === "running"
      ? ["Processing", "bg-info-soft text-info"]
      : run.final_status === "approved"
        ? ["Approved", "bg-ok-soft text-ok"]
        : run.final_status === "rejected"
          ? ["Rejected", "bg-bad-soft text-bad"]
          : run.status === "failed"
            ? ["Could not process", "bg-bad-soft text-bad"]
            : ["Needs review", "bg-warn-soft text-warn"];
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
        {label === "Processing" && <Spinner />}
        {label}
      </span>
      {run.fraud && <span className="whitespace-nowrap rounded-full bg-bad px-2.5 py-1 text-xs font-semibold text-white">Fraud warning</span>}
    </span>
  );
}

export const Spinner = () => (
  <span aria-hidden className="inline-block size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
);

export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-xl border border-line bg-surface ${className}`}>{children}</section>
);

export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad">
    {children}
  </p>
);

export function Button({ tone = "primary", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "quiet" | "danger" }) {
  const look = {
    primary: "bg-ink text-white hover:bg-black",
    quiet: "border border-line bg-surface hover:border-ink",
    danger: "border border-bad text-bad bg-surface hover:bg-bad-soft",
  }[tone];
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${look} ${props.className ?? ""}`}
    />
  );
}

export const linkLook = "text-info underline underline-offset-2 hover:text-ink";

/** Shown until the first data arrives. */
export const Loading = ({ error }: { error?: string }) =>
  error ? (
    <Problem>Could not load this page: {error}. It will keep trying.</Problem>
  ) : (
    <p role="status" className="flex items-center gap-2 py-8 text-muted">
      <Spinner /> Loading…
    </p>
  );

/** Shown when a later refresh fails: the old data stays on screen, but is marked as old. */
export const Stale = ({ error }: { error: string }) => (error ? <Problem>Could not refresh, so this may be out of date: {error}</Problem> : null);

export const Empty = ({ children }: { children: ReactNode }) => <div className="px-5 py-10 text-center text-muted">{children}</div>;

export const Tag = ({ tone = "plain", children }: { tone?: "ok" | "warn" | "bad" | "info" | "plain"; children: ReactNode }) => {
  const look = { ok: "bg-ok-soft text-ok", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", info: "bg-info-soft text-info", plain: "bg-canvas text-muted" }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look}`}>{children}</span>;
};

export function PageHeader({ title, about, back, children }: { title: ReactNode; about?: ReactNode; back?: { href: string; label: string }; children?: ReactNode }) {
  return (
    <div>
      {back && (
        <Link href={back.href} className={`mb-3 inline-block py-1 text-sm ${linkLook}`}>
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-3xl font-semibold tracking-tight text-balance">{title}</h1>
          {about && <div className="mt-2 max-w-prose text-muted">{about}</div>}
        </div>
        {children && <div className="flex flex-wrap gap-2">{children}</div>}
      </div>
    </div>
  );
}

export type Column<T> = { head: string; cell: (row: T) => ReactNode; right?: boolean; sort?: (row: T) => string | number };
export type Sort = { by: string; down: boolean };

/** A table on wide screens, and a list of cards on phones so nothing scrolls sideways. The first column is each card's title. */
export function Table<T>({ caption, columns, rows, rowKey, sort, onSort }: { caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; sort?: Sort; onSort?: (by: string) => void }) {
  return (
    // Roles are written out because browsers drop them when a table is laid out as cards.
    <table role="table" className="w-full text-left text-sm max-md:block">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="text-muted max-md:hidden">
        <tr role="row">
          {columns.map((c) => (
            <th
              key={c.head}
              role="columnheader"
              scope="col"
              aria-sort={sort && c.sort ? (sort.by === c.head ? (sort.down ? "descending" : "ascending") : "none") : undefined}
              className={`px-5 py-3 font-medium ${c.right ? "text-right" : ""}`}
            >
              {c.sort && onSort ? (
                <button type="button" onClick={() => onSort(c.head)} className={`-m-1 inline-flex cursor-pointer items-center gap-1 rounded p-1 hover:text-ink ${sort?.by === c.head ? "font-semibold text-ink" : ""}`}>
                  {c.head}
                  <span aria-hidden className="w-3">{sort?.by === c.head ? (sort.down ? "↓" : "↑") : ""}</span>
                </button>
              ) : (
                c.head
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="divide-y divide-line border-line max-md:block md:border-t">
        {rows.map((row) => (
          <tr key={rowKey(row)} role="row" className="hover:bg-canvas max-md:grid max-md:gap-1.5 max-md:px-5 max-md:py-4">
            {columns.map((c, i) => (
              <td key={c.head} role="cell" className={`align-top md:px-5 md:py-3 ${c.right ? "tabular-nums md:text-right" : ""} ${i ? "max-md:flex max-md:justify-between max-md:gap-4" : "max-md:mb-1"}`}>
                {i > 0 && (
                  <span aria-hidden className="shrink-0 text-muted md:hidden">
                    {c.head}
                  </span>
                )}
                <div className={`min-w-0 break-words ${i ? "max-md:text-right" : ""}`}>{c.cell(row)}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- page frame

const LINKS = [
  { href: "/", label: "Process" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/records", label: "Records" },
];

export function Header() {
  const path = usePathname();
  const current = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/dashboard" && path.startsWith("/runs")));
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 sm:px-6">
        <Link href="/" className="text-sm font-semibold">
          Meridian Foods <span className="font-normal text-muted">Accounts Payable</span>
        </Link>
        <nav aria-label="Main" className="flex gap-1">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={current(l.href) ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm ${current(l.href) ? "bg-canvas font-semibold" : "text-muted hover:text-ink"}`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

export function PasscodeDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<(ok: boolean) => void>(() => {});
  const [error, setError] = useState("");

  useEffect(() => {
    askPasscode = () =>
      new Promise((resolve) => {
        answer.current = resolve;
        setError("");
        dialog.current?.showModal();
      });
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: new FormData(form).get("passcode") }),
    });
    if (!res.ok) return setError((await res.json()).error);
    form.reset();
    answer.current(true);
    dialog.current?.close();
  }

  return (
    <dialog ref={dialog} onClose={() => answer.current(false)} className="m-auto w-[min(24rem,calc(100%-2rem))] rounded-xl p-6 backdrop:bg-black/40">
      <form onSubmit={submit} className="grid gap-4">
        <div>
          <h2 className="text-lg font-semibold">Enter the passcode</h2>
          <p className="mt-1 text-sm text-muted">Anyone can look around. Processing invoices, making decisions and editing records need the passcode.</p>
        </div>
        <label className="grid gap-1 text-sm font-medium">
          Passcode
          <input name="passcode" type="password" required autoFocus className="min-h-10 rounded-lg border border-line px-3" />
        </label>
        {error && <Problem>{error}</Problem>}
        <div className="flex justify-end gap-2">
          <Button tone="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit">Continue</Button>
        </div>
      </form>
    </dialog>
  );
}
