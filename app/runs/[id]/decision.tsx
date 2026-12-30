import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Field } from "@/components/editor";
import { RecordRefs } from "@/components/evidence";
import { Icon, type IconName } from "@/components/icons";
import { Button, FraudMark, isActive, linkLook, money, Problem, Spinner } from "@/components/ui";
import type { RunRow } from "@/lib/db";
import { nextStep } from "@/lib/rules/next";
import { STAGES } from "@/lib/types";
import { useAction, type Data, type Reload } from "./data";
import { keyFigures } from "./figures";

const LOOK: Record<string, { words: string; icon: IconName; border: string; top: string; ink: string }> = {
  approved: { words: "Approved", icon: "ok", border: "border-ok/50", top: "bg-ok-soft", ink: "text-ok" },
  review: { words: "Held for a person to check", icon: "warn", border: "border-warn-line", top: "bg-warn-soft", ink: "text-warn" },
  rejected: { words: "Rejected", icon: "bad", border: "border-bad/50", top: "bg-bad-soft", ink: "text-bad" },
  running: { words: "", icon: "waiting", border: "border-info/50", top: "bg-info-soft", ink: "text-info" },
};
const READ_REPLY = { confirmation: "Read the confirmation", rejection: "Read the reply", query: "Read the drafted question" };

/** The answer first: what was decided, why, and what to do about it. */
export function Decision({ data, reload, openReply }: { data: Data; reload: Reload; openReply: () => void }) {
  const { run, original, versions } = data;
  const heading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);
  const running = isActive(run);
  const state = running ? "running" : (run.final_status ?? "review");
  const look = LOOK[state];
  const now = STAGES.find((s) => data.events.some((e) => e.stage === s.id && e.status === "running"));
  const words = running ? (now ? `${now.label}…` : "Starting…") : look.words + (run.review ? " by a person" : "");

  // The form that was used has gone, so take the person to the result. Screen readers then read it out.
  useEffect(() => {
    if (!acted.current || state === "review") return;
    acted.current = false;
    heading.current?.focus();
  }, [state]);
  const onDone = () => {
    acted.current = true;
  };

  const problems = running ? [] : (run.findings?.filter((f) => f.status === "review" || f.status === "reject") ?? []);
  const next = running || run.review ? null : nextStep(run.findings ?? [], run.records?.vendor?.name ?? null);
  const links = problems.flatMap((f) => f.evidence?.map((e) => e.link) ?? []);
  const linked = original && links.some((l) => l?.kind === "run" && l.id === original.id);
  const figures = running || run.review ? null : keyFigures(data);
  const reviewing = run.status === "done" && state === "review";
  const part = "border-t border-line px-4 py-3";

  return (
    <section aria-label="Decision" className={`overflow-hidden rounded-md border bg-surface ${look.border}`}>
      <div className={`px-4 py-3 ${look.top}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 ref={heading} tabIndex={-1} className={`flex items-center gap-2 text-lg leading-6 font-semibold outline-none ${look.ink}`}>
            {running ? <Spinner /> : <Icon name={look.icon} />}
            {words}
          </h2>
          {run.fraud && !running && <FraudMark />}
        </div>
        {/* Says each step, then the result, to someone who cannot see them change. */}
        <p role="status" className="sr-only">
          {!run.review && words}
        </p>
        {!running && (
          <div className="mt-1.5 grid max-w-prose gap-1.5 text-[0.9375rem] text-pretty leading-[1.375rem] break-words">
            {run.review_note && (
              <p>
                <span className="font-semibold">Their reason:</span> {run.review_note}
              </p>
            )}
            {problems.length > 0 && run.review && <p className="mt-1 font-semibold">It was held because:</p>}
            {problems.length > 0
              ? problems.map((f, i) => (
                  <p key={i}>
                    <span className="font-semibold">{f.title}.</span> {f.detail}
                  </p>
                ))
              : !run.review_note && <p>{run.explanation?.replace(/^(Approved|Rejected|Held for a person to check)\. /, "")}</p>}
          </div>
        )}
      </div>

      {running && <Steps done={data.events.filter((e) => e.status !== "running").length} />}

      {figures && (
        <dl className={`grid gap-px border-t border-line bg-line ${figures.some((f) => f.text) ? "sm:grid-cols-2" : `grid-cols-2 ${figures.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}`}>
          {figures.map((f) => (
            <div key={f.label} className={`min-w-0 px-4 py-2.5 ${f.bad ? "bg-bad-soft text-bad" : "bg-surface"} ${figures.length === 3 && f.bad ? "max-sm:col-span-2" : ""}`}>
              <dt className={`text-xs ${f.bad ? "" : "text-muted"}`}>{f.label}</dt>
              <dd className={`font-semibold break-words tabular-nums ${f.text ? "text-base" : "text-xl leading-7"}`}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {next && (
        <div className={part}>
          <h3 className="font-semibold">What to do next</h3>
          <p className="mt-0.5 max-w-prose text-pretty">{next}</p>
        </div>
      )}
      {!running && (links.some(Boolean) || original || run.reply || run.storage_key) && (
        <p className={`flex flex-wrap gap-x-5 gap-y-1 px-4 pb-3 ${next ? "-mt-1" : "border-t border-line pt-3"} ${links.some(Boolean) || original || run.reply ? "" : "xl:hidden"}`}>
          <RecordRefs links={links} used={run.records} versions={versions} />
          {original && !linked && (
            <Link href={`/runs/${original.id}`} className={linkLook}>
              Open invoice {original.invoiceNumber}
            </Link>
          )}
          {run.reply && (
            <button type="button" onClick={openReply} className={`cursor-pointer ${linkLook}`}>
              {READ_REPLY[run.reply.kind]}
            </button>
          )}
          {/* On wide screens the invoice is already beside this. */}
          {run.storage_key && (
            <a href={`/api/runs/${run.id}/file`} target="_blank" className={`xl:hidden ${linkLook}`}>
              Open the invoice PDF
            </a>
          )}
        </p>
      )}
      {run.status === "failed" && <Retry run={run} reload={reload} className={part} onDone={onDone} />}
      {reviewing && <Review data={data} reload={reload} className={part} onDone={onDone} />}
    </section>
  );
}

/** How far the checks have got. These are real steps, not a guess at the time left. */
const Steps = ({ done }: { done: number }) => (
  <div className="flex items-center gap-3 border-t border-line px-4 py-3">
    <div role="progressbar" aria-label="Checks finished" aria-valuemin={0} aria-valuemax={STAGES.length} aria-valuenow={done} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full bg-info motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${(done / STAGES.length) * 100}%` }} />
    </div>
    <span className="text-muted tabular-nums">
      {done} of {STAGES.length} steps
    </span>
  </div>
);

function Retry({ run, reload, className, onDone }: { run: RunRow; reload: Reload; className: string; onDone: () => void }) {
  const action = useAction(run.id, reload, onDone);
  return (
    <div className={`grid justify-items-start gap-3 ${className}`}>
      <div>
        <h3 className="font-semibold">What to do next</h3>
        <p className="mt-0.5 max-w-prose break-words">Try it again. If it fails a second time, check the PDF opens properly. The error was: {run.error}</p>
      </div>
      <Button busy={action.working} onClick={() => action.run({ action: "retry" })}>
        Try again
      </Button>
      {action.error && <Problem>{action.error}</Problem>}
    </div>
  );
}

/** Approve and Reject look equally strong on purpose: the page must not push towards paying. */
function Review({ data: { run, pos }, reload, className, onDone }: { data: Data; reload: Reload; className: string; onDone: () => void }) {
  const action = useAction(run.id, reload, onDone);
  const [note, setNote] = useState("");
  const [po, setPo] = useState(run.po_number ?? "");
  const [chosen, setChosen] = useState("");
  const [missing, setMissing] = useState<{ po?: string; note?: string }>({});
  const form = useRef<HTMLFormElement>(null);
  const canApprove = run.vendor_id !== null && run.taxable !== null && pos.length > 0;
  const decide = (decision: "approve" | "reject") => {
    const gaps = {
      ...(decision === "approve" && !po ? { po: "Choose the order this is for" } : {}),
      ...(note.trim() ? {} : { note: "Say why, so others can follow the decision" }),
    };
    setMissing(gaps);
    setChosen(decision);
    if (!Object.keys(gaps).length) void action.run({ action: "review", decision, note, poNumber: po });
    else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
  };
  const total = run.extracted?.total;
  return (
    <form ref={form} aria-label="Your decision" onSubmit={(ev) => ev.preventDefault()} className={`grid grid-cols-1 gap-3 ${className}`}>
      <h3 className="font-semibold">Your decision</h3>
      {!canApprove && <p className="max-w-prose text-muted">This cannot be approved until its vendor, pre-tax amount and an order with that vendor are known. You can reject it.</p>}
      <div className={`grid grid-cols-1 gap-3 ${canApprove ? "sm:grid-cols-[17rem_minmax(0,1fr)]" : ""}`}>
        {canApprove && (
          <Field label="Purchase order" error={missing.po} hint={pos.find((o) => o.number === po)?.description}>
            {(p) => (
              <select {...p} value={po} onChange={(ev) => setPo(ev.target.value)}>
                <option value="">Choose an order</option>
                {pos.map((o) => (
                  <option key={o.number} value={o.number}>
                    {o.number}, {money(o.amount - o.billed)} left
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label="Reason, kept on record" error={missing.note}>
          {(p) => <textarea {...p} value={note} onChange={(ev) => setNote(ev.target.value)} rows={2} placeholder="For example: agreed with the buyer by phone" />}
        </Field>
      </div>
      {action.error && <Problem>{action.error}</Problem>}
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button tone="quiet" className="max-sm:flex-1" disabled={action.working} busy={action.working && chosen === "approve"} onClick={() => decide("approve")}>
            Approve{total != null && ` ${money(total)}`}
          </Button>
        )}
        <Button tone="danger" className="max-sm:flex-1" disabled={action.working} busy={action.working && chosen === "reject"} onClick={() => decide("reject")}>
          Reject
        </Button>
      </div>
    </form>
  );
}
