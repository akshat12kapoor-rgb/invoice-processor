"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { usePrevious, useRecordVisit } from "./trail";

// ---------------------------------------------------------------- formatting

export const money = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** For lists where space is short. */
export const shortDay = (date: string) => new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export const day = (date: string) => new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** How long something has been waiting, in words. */
export function waited(since: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
  if (minutes < 1) return "under 1 min";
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
/** Set by the menu, so its count is right straight after a change. */
let afterChange = () => {};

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
  if (init?.method) {
    lastSeen.clear();
    afterChange();
  }
  return body;
}

export const post = <T = { ok: true }>(url: string, body: unknown) =>
  api<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** The last answer to each address, so going back shows a page at once, at the same place, while it refreshes. */
const lastSeen = new Map<string, unknown>();

/** Keeps a screen up to date by asking again every `every(data)` ms. Pauses while the tab is hidden. */
export function useLive<T>(url: string, every: (data: T | null) => number) {
  const [data, setData] = useState<T | null>(() => (lastSeen.get(url) as T | undefined) ?? null);
  const [error, setError] = useState("");
  const interval = useRef(every);
  const latest = useRef(data);
  useEffect(() => {
    interval.current = every;
  });

  const load = useCallback(async () => {
    try {
      const next = await api<T>(url);
      latest.current = next;
      lastSeen.set(url, next);
      setData(next);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load");
    }
  }, [url]);

  const again = useRef(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (!document.hidden) await load();
      again.current();
    };
    again.current = () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(tick, interval.current(latest.current));
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [load]);

  /** Asks now, then goes back to a regular rhythm that suits what came back. */
  const reload = useCallback(async () => {
    await load();
    again.current();
  }, [load]);

  return { data, error, reload };
}

// ---------------------------------------------------------------- building blocks

export type RunState = { status: string; final_status: string | null; fraud?: boolean };
export type Tone = "ok" | "warn" | "bad" | "info" | "plain";

const INK: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", bad: "text-bad", info: "text-info", plain: "text-muted" };
const MARK: Record<Tone, IconName | null> = { ok: "ok", warn: "warn", bad: "bad", info: "info", plain: null };

/** A status in words, with a colour and an icon that repeat it. */
export const Tag = ({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${INK[tone]}`}>
    {MARK[tone] && <Icon name={MARK[tone]} />}
    {children}
  </span>
);

export const isActive = (run: RunState) => run.status === "queued" || run.status === "running";
/** Held or failed, so a person has to deal with it. */
export const isWaiting = (run: RunState) => !isActive(run) && run.final_status !== "approved" && run.final_status !== "rejected";

export function Badge({ run }: { run: RunState }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {isActive(run) ? (
        <span className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap text-info">
          <Spinner /> Processing
        </span>
      ) : run.final_status === "approved" ? (
        <Tag tone="ok">Approved</Tag>
      ) : run.final_status === "rejected" ? (
        <Tag tone="bad">Rejected</Tag>
      ) : run.status === "failed" ? (
        <Tag tone="bad">Could not process</Tag>
      ) : (
        <Tag tone="warn">Needs review</Tag>
      )}
      {run.fraud && <FraudMark />}
    </span>
  );
}

export const FraudMark = () => (
  <span className="inline-flex items-center gap-1 rounded bg-bad py-0.5 pr-2 pl-1.5 text-sm font-semibold whitespace-nowrap text-white">
    <Icon name="fraud" /> Fraud warning
  </span>
);

export const Spinner = () => (
  <span aria-hidden className="inline-block size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
);

export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-md border border-line bg-surface ${className}`}>{children}</section>
);

/** The title of a panel, with anything that belongs beside it. */
export const CardTitle = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-2.5">
    <h2 className="font-semibold">{children}</h2>
    {aside}
  </div>
);

export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded border border-bad/30 bg-bad-soft px-4 py-2.5 text-bad">
    {children}
  </p>
);

/** `busy` turns the button into its own progress bar. We cannot know how long it will take, so the bar only says "working". */
export function Button({ tone = "primary", busy = false, disabled, children, className = "", ...props }: React.ComponentProps<"button"> & { tone?: "primary" | "quiet" | "danger"; busy?: boolean }) {
  const look = {
    primary: "bg-info text-white hover:bg-nav",
    quiet: "border border-line-strong bg-surface hover:border-ink hover:bg-head",
    danger: "border border-bad text-bad bg-surface hover:bg-bad-soft",
  }[tone];
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`relative inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded px-4 font-semibold transition-colors disabled:cursor-not-allowed ${busy ? "" : "disabled:opacity-50"} ${look} ${className}`}
    >
      {children}
      {busy && (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current/20 motion-safe:animate-arrive">
          <span className="block h-full w-1/3 bg-current motion-safe:animate-working motion-reduce:w-full" />
        </span>
      )}
    </button>
  );
}

export const linkLook = "text-info underline underline-offset-2 hover:text-ink";

/** The outline of a page until its first data arrives. It waits a moment, so a quick answer shows no outline at all. */
export const Loading = ({ error }: { error?: string }) =>
  error ? (
    <Problem>Could not load this page: {error}. It will keep trying.</Problem>
  ) : (
    <div role="status" className="grid grid-cols-1 gap-4 motion-safe:animate-outline">
      <span className="sr-only">Loading…</span>
      {[3, 6].map((lines) => (
        <div key={lines} aria-hidden className="grid gap-4 rounded-md border border-line bg-surface p-4">
          {Array.from({ length: lines }, (_, i) => (
            <span key={i} className="flex justify-between gap-6 motion-safe:animate-pulse">
              <span className="h-4 rounded bg-line" style={{ width: `${[38, 52, 44][i % 3]}%` }} />
              <span className="h-4 w-1/6 rounded bg-line" />
            </span>
          ))}
        </div>
      ))}
    </div>
  );

/** The class that fades content in over its outline. Empty when the content was there from the start. */
export function useFadeIn(data: unknown) {
  const [waited] = useState(!data);
  return waited ? "motion-safe:animate-arrive" : "";
}

/** Names the browser tab once the page knows what it is showing. */
export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) document.title = `${title} | Invoice processing`;
  }, [title]);
}

/** Shown when a later refresh fails: the old data stays on screen, but is marked as old. */
export const Stale = ({ error }: { error: string }) => (error ? <Problem>Could not refresh, so this may be out of date: {error}</Problem> : null);

/** What a save did. It takes the keyboard there, because the form that was used has gone. */
export function Saved({ children }: { children: ReactNode }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <p ref={box} role="status" tabIndex={-1} className="flex items-start gap-2 rounded border border-ok/40 bg-ok-soft px-4 py-2.5 text-ok outline-none">
      <Icon name="ok" className="mt-px size-[1.25em]" />
      <span>{children}</span>
    </p>
  );
}

/** A short list with nothing in it needs only a line, not a large empty box. */
export const None = ({ children }: { children: ReactNode }) => <p className="max-w-prose px-4 py-3 text-muted">{children}</p>;

export const Empty = ({ children }: { children: ReactNode }) => <div className="px-4 py-8 text-center text-muted">{children}</div>;

type Fact = [label: string, value: ReactNode];

/** The way back: to the page this one was opened from if we know it, and always to the list it belongs to. */
function BackLinks({ href, label, all = label }: { href: string; label: string; all?: string }) {
  const { previous, goBack } = usePrevious();
  const look = `inline-flex min-h-6 items-center ${linkLook}`;
  return (
    <nav aria-label="Back" className="flex flex-wrap gap-x-5">
      <Link href={previous ? previous.path + previous.search : href} onNavigate={previous ? goBack : undefined} className={`-ml-1 ${look}`}>
        <Icon name="back" /> {previous ? `Back to ${previous.name}` : label}
      </Link>
      {previous && previous.path !== href && (
        <Link href={href} className={look}>
          {all}
        </Link>
      )}
    </nav>
  );
}

/**
 * The strip at the top of every page: where you are, what it is, and the few facts that identify it.
 * `name` is what a link back to this page calls it. Pages without one, such as forms, are never linked back to.
 */
export function PageHeader({ title, name, about, back, facts, children }: { title: ReactNode; name?: string | null; about?: ReactNode; back?: { href: string; label: string; all?: string }; facts?: Fact[]; children?: ReactNode }) {
  useRecordVisit(name, !back);
  return (
    <header className="-mx-4 -mt-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-line bg-surface px-4 py-3 lg:-mx-6 lg:-mt-6 lg:px-6">
      <div className="min-w-0">
        {back && <BackLinks {...back} />}
        <h1 tabIndex={-1} className="outline-none text-xl leading-7 font-semibold text-balance break-words">{title}</h1>
        {about && <div className="mt-0.5 max-w-prose text-muted">{about}</div>}
      </div>
      {facts && (
        <dl className="flex min-w-0 flex-wrap gap-x-7 gap-y-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="font-semibold break-words tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

export type Column<T> = { head: string; cell: (row: T) => ReactNode; right?: boolean; sort?: (row: T) => string | number };
export type Sort = { by: string; down: boolean };

const CONTAINER = { narrow: "@container/narrow", wide: "@container/wide", never: "" };

/**
 * A table that turns into a list of cards when it does not fit, so nothing scrolls sideways. The first column
 * is each card's title. `cards` says when: below about 30rem, below about 56rem for many columns, or never.
 * `card` replaces the usual list of labels and values with a shorter layout.
 */
export function Table<T>({ caption, columns, rows, rowKey, sort, onSort, cards = "wide", card }: { caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; sort?: Sort; onSort?: (by: string) => void; cards?: keyof typeof CONTAINER; card?: (row: T) => ReactNode }) {
  const pad = cards === "never" ? "px-2 first:pl-4 last:pr-4 sm:px-4" : "px-4";
  return (
    <div className={CONTAINER[cards]}>
      {/* Roles are written out because browsers drop them when a table is laid out as cards. */}
      <table role="table" className="w-full text-left stack:block">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup" className="bg-head text-xs text-muted stack:hidden">
          <tr role="row">
            {columns.map((c) => (
              <th
                key={c.head}
                role="columnheader"
                scope="col"
                aria-sort={sort && c.sort ? (sort.by === c.head ? (sort.down ? "descending" : "ascending") : "none") : undefined}
                className={`py-2 font-medium ${pad} ${c.right ? "text-right" : ""}`}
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
        <tbody role="rowgroup" className="divide-y divide-line border-t border-line stack:block stack:border-t-0">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row" className={`relative ${card ? "stack:block" : "stack:grid stack:gap-1 stack:px-4 stack:py-3"}`}>
              {card && (
                <td role="cell" className="hidden px-4 py-3 stack:block">
                  {card(row)}
                </td>
              )}
              {columns.map((c, i) => (
                <td key={c.head} role="cell" className={`py-2.5 align-top stack:p-0 ${pad} ${c.right ? "text-right tabular-nums" : ""} ${card ? "stack:hidden" : i ? "stack:flex stack:justify-between stack:gap-4" : ""}`}>
                  {i > 0 && (
                    <span aria-hidden className="hidden shrink-0 text-muted stack:inline">
                      {c.head}
                    </span>
                  )}
                  <div className={`min-w-0 break-words ${i ? "stack:text-right" : ""}`}>{c.cell(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- page frame

const LINKS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Process", icon: "process" },
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/records", label: "Records", icon: "records" },
];

/** A sidebar on wide screens and a bar across the top on smaller ones. */
export function Nav() {
  const path = usePathname();
  const { data, reload } = useLive<{ runs: RunState[]; inbound: unknown[] }>("/api/runs", () => 5000);
  const invoices = data?.runs.filter(isWaiting).length ?? 0;
  const emails = data?.inbound.length ?? 0;
  useEffect(() => {
    afterChange = () => void reload();
  }, [reload]);
  const current = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/dashboard" && path.startsWith("/runs")));
  return (
    <div className="bg-nav text-nav-ink">
      <div className="px-3 py-2.5 lg:sticky lg:top-0 lg:py-5">
        <p className="px-2.5 pb-2 font-semibold text-white lg:pb-5">
          Meridian Foods <span className="text-xs font-normal text-nav-ink lg:block">Accounts Payable</span>
        </p>
        <nav aria-label="Main" className="flex gap-1 lg:grid lg:gap-0.5">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={current(l.href) ? "page" : undefined}
              className={`flex min-h-10 flex-1 items-center justify-center gap-2.5 rounded px-2.5 outline-offset-0 hover:text-white focus-visible:outline-white lg:justify-start ${current(l.href) ? "bg-nav-on font-semibold text-white" : ""}`}
            >
              <Icon name={l.icon} className="size-[1.25em] max-sm:hidden" />
              {l.label}
              {l.href === "/dashboard" && invoices + emails > 0 && (
                <span className="rounded-full bg-count px-1.5 text-xs font-semibold text-nav tabular-nums lg:ml-auto">
                  {invoices + emails}
                  <span className="sr-only">
                    {" "}
                    waiting for a person: {plural(invoices, "invoice")} and {plural(emails, "email")}
                  </span>
                </span>
              )}
            </Link>
          ))}
        </nav>
      </div>
    </div>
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
    <dialog ref={dialog} onClose={() => answer.current(false)} className="m-auto w-[min(24rem,calc(100%-2rem))] rounded-md p-6 text-ink backdrop:bg-nav/60">
      <form onSubmit={submit} className="grid gap-4">
        <div>
          <h2 className="text-lg font-semibold">Enter the passcode</h2>
          <p className="mt-1 text-muted">Anyone can look around. Processing invoices, making decisions and editing records need the passcode.</p>
        </div>
        <label className="grid gap-1 font-medium">
          Passcode
          <input name="passcode" type="password" required autoFocus className="min-h-10 rounded border border-line-strong px-3 max-md:text-base" />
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
