import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button, linkLook, plural, post, Problem, when } from "@/components/ui";
import type { SkippedEmail } from "@/lib/emails";
import { emailStep } from "./figures";

/** Emails that were not taken in. Nobody else will chase these, so they sit above the queue until someone does. */
export function SkippedEmails({ emails, reload }: { emails: SkippedEmail[]; reload: () => Promise<void> }) {
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [cleared, setCleared] = useState<SkippedEmail | null>(null);
  const undo = useRef<HTMLDivElement>(null);

  const mark = async (email: SkippedEmail, handled: boolean) => {
    setWorking(email.id);
    setError("");
    try {
      await post(`/api/emails/${email.id}`, { handled });
      await reload();
      setCleared(handled ? email : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
    }
    setWorking("");
  };
  // The button that was pressed has gone, so move to what replaced it.
  useEffect(() => {
    if (cleared) undo.current?.focus();
  }, [cleared]);

  if (!emails.length && !cleared) return null;
  return (
    <section aria-label="Emails that need a look" className={`rounded-md border bg-surface ${emails.length ? "border-warn-line" : "border-line"}`}>
      {emails.length > 0 && (
        <div className="rounded-t-md bg-warn-soft px-4 py-2.5">
          <h2 className="flex items-center gap-2 font-semibold text-warn">
            <Icon name="mail" />
            {plural(emails.length, "email")} {emails.length === 1 ? "needs" : "need"} a look
          </h2>
          <p className="mt-0.5">Something in {emails.length === 1 ? "this email" : "these emails"} was not taken in, so an invoice could be missed.</p>
        </div>
      )}
      <ul className="divide-y divide-line">
        {emails.map((m) => {
          const next = emailStep(m.note);
          return (
            <li key={m.id} className="grid items-start gap-x-6 gap-y-2.5 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <p className="break-words">
                  <span className="font-semibold">{m.sender}</span>
                  <span className="text-muted">
                    {" "}
                    {m.subject ? `“${m.subject}”` : "No subject"}, {when(m.created_at)}
                  </span>
                </p>
                <p className="mt-0.5 max-w-prose text-pretty break-words">
                  <span className="font-medium">{m.note.replace(/\.$/, "")}.</span> {next.step}{" "}
                  {next.vendors && (
                    <Link href="/records/vendors" className={linkLook}>
                      Open vendors
                    </Link>
                  )}
                </p>
              </div>
              <Button tone="quiet" className="justify-self-start" busy={working === m.id} disabled={Boolean(working)} onClick={() => mark(m, true)}>
                Mark as dealt with<span className="sr-only">: email from {m.sender}</span>
              </Button>
            </li>
          );
        })}
      </ul>
      {error && (
        <div className="p-3">
          <Problem>{error}</Problem>
        </div>
      )}
      {cleared && (
        <div ref={undo} role="status" tabIndex={-1} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 outline-none ${emails.length ? "border-t border-line" : ""}`}>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="ok" className="size-[1.25em] text-ok" /> Email from {cleared.sender} marked as dealt with.
          </span>
          <button type="button" disabled={Boolean(working)} onClick={() => mark(cleared, false)} className={`min-h-8 cursor-pointer ${linkLook}`}>
            Undo
          </button>
        </div>
      )}
    </section>
  );
}
