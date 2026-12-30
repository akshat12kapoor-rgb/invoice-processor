import { useState } from "react";
import { EvidenceTable } from "@/components/evidence";
import { Icon, type IconName } from "@/components/icons";
import { Card, CardTitle, isActive, linkLook, Spinner, took } from "@/components/ui";
import { STAGES, type Finding, type PoCandidate, type StageId } from "@/lib/types";
import type { Data } from "./data";
import { Fields } from "./document";

type StageData = { findings?: Finding[]; candidates?: PoCandidate[]; error?: string };

const NAME: Record<StageId, string> = {
  intake: "Received",
  extract: "Read invoice",
  validate: "Complete",
  vendor: "Vendor",
  duplicate: "Duplicate",
  po: "Purchase order",
  amount: "Amount",
  receipt: "Delivery",
  decide: "Decision",
};
const MARK: Record<string, { icon: IconName; tone: string; word: string }> = {
  running: { icon: "waiting", tone: "text-info", word: "Running" },
  pass: { icon: "ok", tone: "text-ok", word: "Passed" },
  flag: { icon: "warn", tone: "text-warn", word: "Needs attention" },
  fail: { icon: "bad", tone: "text-bad", word: "Failed" },
  skipped: { icon: "skipped", tone: "text-muted", word: "Not checked" },
  waiting: { icon: "waiting", tone: "text-line-strong", word: "Waiting" },
};
const FINDING = { pass: "text-ok", note: "text-info", review: "text-warn", reject: "text-bad" };
const FINDING_WORD = { pass: "Passed", note: "Note", review: "To check", reject: "Rejected" };
const isProblem = (status?: string) => status === "flag" || status === "fail";

/** Every step, one line each. Problems come first and start open. */
export function Checks({ data: { run, events, versions } }: { data: Data }) {
  // The button opens or closes them all.
  const [all, setAll] = useState<boolean | null>(null);
  const running = isActive(run);
  const steps = STAGES.map((s) => ({ ...s, ev: events.find((x) => x.stage === s.id) }));
  // While it runs, everything in order. Afterwards the panel above gives the decision, so that row goes,
  // and so do steps that never ran. Invoices from before the delivery check existed have no such step.
  const done = steps.filter((s) => s.id !== "decide" && s.ev && !(s.ev.status === "skipped" && !s.ev.summary));
  const rows = running ? steps : [...done.filter((s) => isProblem(s.ev!.status)), ...done.filter((s) => !isProblem(s.ev!.status))];
  const never = running ? [] : steps.filter((s) => s.id !== "decide" && s.ev?.status === "skipped" && !s.ev.summary);
  const count = (test: (status: string) => boolean) => done.filter((s) => test(s.ev!.status)).length;
  const [problems, passed] = [count(isProblem), count((s) => s === "pass")];

  return (
    <Card>
      <CardTitle
        aside={
          !running && (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-muted">
                {problems > 0 && `${problems} ${problems === 1 ? "problem" : "problems"}, `}
                {passed} passed, in {took(run.started_at, run.finished_at)}
              </span>
              <button type="button" onClick={() => setAll(!all)} className={`min-h-6 cursor-pointer ${linkLook}`}>
                {all ? "Hide all evidence" : "Show all evidence"}
              </button>
            </span>
          )
        }
      >
        Checks
      </CardTitle>
      <ol className="divide-y divide-line">
        {rows.map((s) => {
          const { ev } = s;
          const mark = MARK[ev?.status ?? "waiting"];
          const d = (ev?.data ?? {}) as StageData;
          const fields = s.id === "extract" && run.extracted !== null;
          const hasDetail = Boolean(fields || d.findings?.length || d.candidates?.length || d.error);
          const time = ev?.finished_at && Date.parse(ev.finished_at) - Date.parse(ev.started_at!) >= 1000 ? took(ev.started_at, ev.finished_at) : "";
          const row = (
            <span className="grid w-full grid-cols-[1.25rem_minmax(0,1fr)_auto_1.25rem] items-center gap-x-2.5 sm:grid-cols-[1.25rem_8rem_minmax(0,1fr)_auto_1.25rem]">
              <span className={mark.tone}>
                {ev?.status === "running" ? <Spinner /> : <Icon name={mark.icon} />}
                <span className="sr-only">{mark.word}: </span>
              </span>
              <span className={isProblem(ev?.status) ? "font-semibold" : ev ? "font-medium" : "text-muted"}>{NAME[s.id]}</span>
              <span className={`min-w-0 break-words max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2 ${isProblem(ev?.status) ? "" : "text-muted"}`}>{ev?.summary || s.about}</span>
              <span className="text-xs text-muted tabular-nums max-sm:col-start-3 max-sm:row-start-1">{time}</span>
              <Icon name="open" className={`size-5 text-muted group-open:rotate-90 motion-safe:transition-transform max-sm:col-start-4 max-sm:row-start-1 ${hasDetail ? "" : "invisible"}`} />
            </span>
          );
          return (
            <li key={s.id}>
              {hasDetail ? (
                <details key={String(all)} className="group" open={all ?? isProblem(ev?.status)}>
                  <summary className={`flex cursor-pointer list-none px-4 py-2 -outline-offset-2 hover:bg-canvas [&::-webkit-details-marker]:hidden ${ev?.status === "flag" ? "bg-warn-soft/50" : ev?.status === "fail" ? "bg-bad-soft/50" : ""}`}>{row}</summary>
                  <div className="grid grid-cols-1 gap-2.5 px-4 pt-1.5 pb-4 sm:pl-[2.875rem]">
                    {/* A problem is explained at the top of the page, so only its evidence is repeated here. */}
                    {d.findings
                      ?.filter((f) => !f.evidence?.length || f.status === "pass" || f.status === "note")
                      .map((f, i) => (
                        <p key={i} className="max-w-prose text-pretty break-words">
                          <span className={`font-semibold ${FINDING[f.status]}`}>
                            {FINDING_WORD[f.status]}: {f.title}.
                          </span>{" "}
                          {f.detail}
                        </p>
                      ))}
                    {d.findings && <EvidenceTable step={NAME[s.id]} findings={d.findings} used={run.records} versions={versions} />}
                    {fields && (
                      <div className="overflow-hidden rounded border border-line">
                        <h3 className="px-4 pt-3 font-semibold">What the AI read</h3>
                        <Fields run={run} />
                      </div>
                    )}
                    {d.candidates && d.candidates.length > 1 && (
                      <div>
                        <p className="font-semibold">Orders considered</p>
                        <ul className="mt-1 grid gap-1">
                          {d.candidates.map((c) => (
                            <li key={c.number}>
                              {c.number}, {c.description}: {c.score}/100 ({c.reasons.join(", ")})
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {d.error && <p className="break-words text-bad">{d.error}</p>}
                  </div>
                </details>
              ) : (
                <div className="px-4 py-2">{row}</div>
              )}
            </li>
          );
        })}
      </ol>
      {never.length > 0 && <p className="border-t border-line px-4 py-2.5 text-muted">Not done, because an earlier step failed: {never.map((s) => s.label.toLowerCase()).join(", ")}.</p>}
    </Card>
  );
}
