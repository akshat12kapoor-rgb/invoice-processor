const PATHS = {
  ok: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0m4.3.2 2.2 2.2 4.2-4.6",
  warn: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0M10 6.2v4.4M10 13.6v.1",
  bad: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0m4.9-2.6 5.2 5.2m0-5.2-5.2 5.2",
  info: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0M10 9.4v4.4M10 6.4v.1",
  skipped: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0M7 10h6",
  waiting: "M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0",
  fraud: "M10 2.6 16 5v4.6c0 3.6-2.4 6.3-6 7.8-3.6-1.5-6-4.2-6-7.8V5zM10 6.8v3.6M10 13v.1",
  open: "m8 5 5 5-5 5",
  back: "m12 5-5 5 5 5",
  down: "m5 8 5 5 5-5",
  sort: "M6.5 4v12m0 0-3-3m3 3 3-3M13.5 16V4m0 0-3 3m3-3 3 3",
  tick: "m4.5 10.5 3.5 3.5 7.5-8",
  mail: "M3 5h14v10H3zM3.4 5.6 10 11l6.6-5.4",
  process: "M10 3v9m-3.5-3.5L10 12l3.5-3.5M4 16h12",
  dashboard: "M3.5 4.5h13v11h-13zM3.5 8.5h13M8 8.5v7",
  records: "M5 3h10v14H5zM8 7h4M8 10h4M8 13h2",
};

export type IconName = keyof typeof PATHS;

/** Decoration only: whatever it means is also written beside it. */
export const Icon = ({ name, className = "size-[1.25em]" }: { name: IconName; className?: string }) => (
  <svg aria-hidden viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
    <path d={PATHS[name]} />
  </svg>
);
