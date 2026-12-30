"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { Button } from "./ui";

/** One button that says how a list is sorted, and opens the other ways to sort it. */
export function SortMenu({ of, value, label, options, onChange, className = "" }: { of: string; value: string; label: string; options: { value: string; label: string }[]; onChange: (value: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = items();
    (all.find((i) => i.ariaChecked === "true") ?? all[0])?.focus();
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const move = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return close();
    if (e.key === "Tab") return setOpen(false);
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to].focus();
  };
  return (
    <div ref={box} className={`relative ${className}`}>
      <Button
        ref={button}
        tone="quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        className="w-full px-3"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" || open) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        <Icon name="sort" className="size-4 text-muted" />
        <span>
          <span className="font-normal text-muted">Sort:</span> {label}
          <span className="sr-only">, {of}</span>
        </span>
        <Icon name="down" className={`-mr-1 size-4 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {open && (
        <div role="menu" aria-label={`Sort ${of}`} onKeyDown={move} className="absolute top-full right-0 z-20 mt-1 grid min-w-full origin-top-right rounded-md border border-line-strong bg-surface p-1 shadow-lg motion-safe:animate-menu">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              tabIndex={-1}
              onClick={() => {
                onChange(o.value);
                close();
              }}
              className={`flex min-h-10 cursor-pointer items-center gap-2 rounded px-2.5 text-left whitespace-nowrap -outline-offset-2 hover:bg-canvas ${o.value === value ? "font-semibold" : ""}`}
            >
              <Icon name="tick" className={`size-4 text-info ${o.value === value ? "" : "invisible"}`} />
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The end of a long list: how much of it is on screen, and buttons for the rest. */
export function ShowMore({ shown, total, step, onChange }: { shown: number; total: number; step: number; onChange: (count: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  if (total <= step) return null;
  const left = total - shown;
  const show = (count: number) => {
    onChange(count);
    // The button just used may be gone, so keep the keyboard here and not back at the top of the page.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) box.current?.querySelector("button")?.focus({ preventScroll: true });
      if (count === step) box.current?.scrollIntoView({ block: "nearest" });
    });
  };
  return (
    <div ref={box} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-2.5">
      <p className="text-muted">
        Showing {shown} of {total}
      </p>
      <div className="flex flex-wrap gap-2">
        {left > step && (
          <Button tone="quiet" onClick={() => show(shown + step)}>
            Show {step} more
          </Button>
        )}
        {left > 0 && (
          <Button tone="quiet" onClick={() => show(total)}>
            {left > step ? `Show all ${total}` : `Show ${left} more`}
          </Button>
        )}
        {shown > step && (
          <Button tone="quiet" onClick={() => show(step)}>
            Show fewer
          </Button>
        )}
      </div>
    </div>
  );
}

type Place = { left: number; right: number; top: number; height: number };
const places = new Map<string, Place>(); // kept while moving between pages that share the same tabs

/**
 * The mark behind the current tab. It glides to a new one: the side facing it moves first, the other catches up.
 * Goes inside a `relative` list, whose current tab has `data-on`.
 */
export function Glide({ id, on, className }: { id: string; on: string; className: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = mark.current!;
    const list = el.parentElement!;
    const put = (p: Place) => Object.assign(el.style, { left: `${p.left}px`, right: `${p.right}px`, top: `${p.top}px`, height: `${p.height}px`, opacity: "1" });
    const place = (glide: boolean) => {
      const tab = list.querySelector<HTMLElement>("[data-on]");
      if (!tab) return void (el.style.opacity = "0");
      const to = { left: tab.offsetLeft, right: list.clientWidth - tab.offsetLeft - tab.offsetWidth, top: tab.offsetTop, height: tab.offsetHeight };
      const from = places.get(id);
      places.set(id, to);
      el.style.transition = "none";
      if (glide && from && from.top === to.top) {
        put(from);
        void el.offsetWidth; // makes the browser start from the old place
        const [first, then] = ["140ms ease-out", "340ms cubic-bezier(0.3, 1.25, 0.5, 1)"];
        el.style.transition = to.left > from.left ? `right ${first}, left ${then}` : `left ${first}, right ${then}`;
      }
      put(to);
    };
    place(true);
    let first = true; // it always reports once straight away
    const resized = new ResizeObserver(() => (first ? (first = false) : place(false)));
    resized.observe(list);
    return () => resized.disconnect();
  }, [id, on]);
  return <span ref={mark} aria-hidden className={`pointer-events-none absolute opacity-0 motion-reduce:transition-none! ${className}`} />;
}

/** A count that rolls once to its new value, so a change is noticed. It stays still when the page loads. */
export function Count({ value }: { value: string }) {
  const [seen, setSeen] = useState<{ now: string; before: string | null }>({ now: value, before: null });
  if (seen.now !== value) setSeen({ now: value, before: seen.now });
  return (
    <span className="relative inline-block overflow-hidden align-bottom">
      {seen.before !== null && (
        <span key={`${seen.before}>${value}`} aria-hidden className="absolute inset-0 motion-safe:animate-roll-out motion-reduce:hidden">
          {seen.before}
        </span>
      )}
      <span key={value} className={`block ${seen.before === null ? "" : "motion-safe:animate-roll-in"}`}>
        {value}
      </span>
    </span>
  );
}
