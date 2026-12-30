"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Edit } from "@/lib/records";
import type { Warning } from "@/lib/types";
import { ApiError, Button, post, Problem, requirePasscode } from "./ui";

export const inputLook = "min-h-10 w-full min-w-0 rounded border border-line-strong bg-surface px-3 py-2 font-normal max-md:text-base aria-invalid:border-bad";

/** Label, control, hint and error, tied together for screen readers. */
export function Field({ label, error, hint, children, hideLabel }: {
  label: string;
  error?: string;
  hint?: string;
  hideLabel?: boolean;
  children: (props: { id: string; "aria-invalid": true | undefined; "aria-describedby": string | undefined; className: string }) => ReactNode;
}) {
  const id = "f-" + label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const notes = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={id} className={hideLabel ? "font-medium md:sr-only" : "font-medium"}>
        {label}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": notes || undefined, className: inputLook })}
      {hint && (
        <p id={`${id}-hint`} className="text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="font-medium text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/** Saves a record. The server checks everything; this shows what it says and collects confirmations. */
export function useEditor(edit: Edit, onSaved: (id: string) => void) {
  const [reason, setReason] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(0); // counts saves the server did not accept

  async function save(values?: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setFields({});
    try {
      const { id } = await post<{ id: string }>("/api/records", { ...edit, values, reason, confirmed: ticked });
      onSaved(id);
    } catch (err) {
      const body = err instanceof ApiError ? err.body : {};
      setFields(body.fields ?? {});
      setWarnings(body.warnings ?? []);
      setRefused((n) => n + 1);
      if (!body.warnings) setError(err instanceof Error ? err.message : "This could not be saved");
    } finally {
      setBusy(false);
    }
  }
  /** Any change to the form makes earlier warnings and confirmations out of date. */
  const touched = () => {
    setWarnings([]);
    setTicked([]);
  };
  /** Rows have moved, so messages about row 2 may now sit beside the wrong item. */
  const rowsMoved = () => {
    touched();
    setFields((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith("lines"))));
  };
  return { save, touched, rowsMoved, reason, setReason, fields, warnings, ticked, setTicked, error, busy, refused };
}

type Editor = ReturnType<typeof useEditor>;

/**
 * Opens a form only once the passcode is in, and after loading the record again. Otherwise a visitor's
 * masked email could end up in the form and be saved over the real one.
 */
export function useOpenForm<T>(reload: () => Promise<void>) {
  const [open, setOpen] = useState<T | null>(null);
  const [error, setError] = useState("");
  const show = async (form: T) => {
    setError("");
    try {
      if (!(await requirePasscode())) return;
      await reload();
      setOpen(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The form could not be opened");
    }
  };
  const close = () => {
    setOpen(null);
    // The form had the keyboard. Unless something else takes it, go back to the top of the page's content.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>("main h1")?.focus();
    });
  };
  return { open, show, close, error };
}

/** The same for a page that is only a form. */
export function PasscodeGate({ reload, children }: { reload: () => Promise<void>; children: ReactNode }) {
  const form = useOpenForm<true>(reload);
  const asked = useRef(false);
  const { show } = form;
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void show(true);
  });
  if (form.open) return children;
  return (
    <div className="grid justify-items-start gap-4 rounded-md border border-line bg-surface p-5">
      <p>Editing records needs the passcode.</p>
      {form.error && <Problem>{form.error}</Problem>}
      <Button onClick={() => form.show(true)}>Enter the passcode</Button>
    </div>
  );
}

/** The end of every form: why, what to confirm, and the buttons. */
export function EditorFooter({ editor, saveLabel, onCancel, danger }: { editor: Editor; saveLabel: string; onCancel: () => void; danger?: boolean }) {
  const { warnings, ticked, fields, error, busy, refused } = editor;
  const box = useRef<HTMLDivElement>(null);
  const waiting = warnings.some((w) => !ticked.includes(w.code));

  // Take the person to the first thing that needs them, but only when a save is refused. Doing it on
  // every change would pull the cursor away while they are typing the correction.
  useEffect(() => {
    if (refused) box.current?.closest("form")?.querySelector<HTMLElement>("[data-confirm], [aria-invalid=true]")?.focus();
  }, [refused]);

  return (
    <div ref={box} className="grid gap-4">
      <Field label="Reason for this change" error={fields.reason} hint="Everyone can read this in the history, so leave out phone numbers and personal details.">
        {(p) => <input {...p} value={editor.reason} onChange={(e) => editor.setReason(e.target.value)} maxLength={500} placeholder="For example: confirmed with their accounts team by phone" />}
      </Field>
      {warnings.length > 0 && (
        <fieldset className="grid gap-3 rounded border border-warn bg-warn-soft p-4">
          <legend className="sr-only">Confirm before saving</legend>
          <p className="font-semibold text-warn">Check before saving</p>
          {warnings.map((w) => (
            <label key={w.code} className="flex cursor-pointer gap-3">
              <input
                type="checkbox"
                data-confirm
                className="mt-0.5 size-5 shrink-0 accent-info"
                checked={ticked.includes(w.code)}
                onChange={(e) => editor.setTicked(e.target.checked ? [...ticked, w.code] : ticked.filter((c) => c !== w.code))}
              />
              <span className="min-w-0 break-words">
                {w.text} <span className="font-semibold">I have checked this.</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {error && <Problem>{error}</Problem>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone={danger ? "danger" : "primary"} busy={busy} disabled={waiting}>
          {saveLabel}
        </Button>
        <Button tone="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Asks for a reason, then deletes. The server refuses if invoices depend on the record. */
export function DeleteForm({ edit, what, onDone, onCancel }: { edit: Omit<Edit, "action">; what: string; onDone: () => void; onCancel: () => void }) {
  const editor = useEditor({ ...edit, action: "delete" }, onDone);
  return (
    <form
      noValidate
      className="grid gap-4 rounded-md border border-bad bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void editor.save();
      }}
    >
      <p className="font-semibold">Delete {what}?</p>
      <EditorFooter editor={editor} saveLabel="Delete" danger onCancel={onCancel} />
    </form>
  );
}
