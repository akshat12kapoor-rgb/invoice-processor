"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useSyncExternalStore } from "react";

/** A page visited in this tab, with its filters, and what a link back to it says. */
type Stop = { path: string; search: string; name: string };

const KEY = "trail";
const NONE: Stop[] = [];
const listeners = new Set<() => void>();
let stops: Stop[] | null = null;

function read(): Stop[] {
  if (!stops) {
    try {
      stops = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Stop[];
    } catch {
      stops = []; // storage is blocked, so the trail only lasts until the page is reloaded
    }
  }
  return stops;
}

function write(next: Stop[]) {
  stops = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  listeners.forEach((tell) => tell());
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/**
 * Adds this page to the trail. A page already on it cuts the trail back to there, so going back never loops.
 * A main page, such as the dashboard, starts a new trail.
 */
export function useRecordVisit(name: string | null | undefined, main: boolean) {
  const path = usePathname();
  useEffect(() => {
    if (!name) return;
    const at = read().findIndex((s) => s.path === path);
    const before = main ? [] : at < 0 ? read() : read().slice(0, at);
    write([...before, { path, search: location.search, name }].slice(-20));
  }, [path, name, main]);
}

/** The page this one was opened from, if it was opened from one of ours. */
export function usePrevious() {
  const path = usePathname();
  const router = useRouter();
  const trail = useSyncExternalStore(subscribe, read, () => NONE);
  const at = trail.findIndex((s) => s.path === path);
  const previous = at < 0 ? trail.at(-1) : trail[at - 1];
  const target = previous && previous.path + previous.search;

  /** Uses the browser's own Back when that leads to the same page, because it also returns to the same place on it. */
  const goBack = useCallback(
    (e: { preventDefault: () => void }) => {
      const { navigation } = window as { navigation?: { currentEntry: { index: number } | null; entries: () => { url: string | null }[] } };
      const last = navigation?.currentEntry && navigation.entries()[navigation.currentEntry.index - 1]?.url;
      if (!last || last !== location.origin + target) return;
      e.preventDefault();
      router.back();
    },
    [router, target],
  );
  return { previous, goBack };
}

/**
 * Keeps a page's filters in its address, so they survive going back, reloading and sharing the link.
 * Empty values are left out. Needs a `Suspense` boundary above it.
 */
export function useAddress(): [URLSearchParams, (change: Record<string, string>) => void] {
  useSearchParams(); // renders again when a link changes the address
  const search = useSyncExternalStore(subscribe, () => location.search, () => "");
  useEffect(() => {
    if (read().some((s) => s.path === location.pathname && s.search !== search)) write(read().map((s) => (s.path === location.pathname ? { ...s, search } : s)));
  }, [search]);
  const set = useCallback((change: Record<string, string>) => {
    const next = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(change)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const text = next.size ? `?${next}` : "";
    history.replaceState(null, "", location.pathname + text);
    listeners.forEach((tell) => tell());
  }, []);
  return [new URLSearchParams(search), set];
}
