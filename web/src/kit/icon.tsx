/** One pen: 1.25 px, square ends, on a 16 px grid. */
const PATHS = {
  home: "M2.5 7 8 2.5 13.5 7v6.5h-11zM6.5 13.5v-4h3v4",
  issues: "M8 2.5 14 13H2zM8 6.5v3M8 11.2v.6",
  alerts: "M4 11.5V7a4 4 0 0 1 8 0v4.5M2.5 11.5h11M6.8 13.8h2.4",
  logs: "M2.5 4h11M2.5 8h7M2.5 12h9",
  traces: "M2.5 3.5h7M5 8h6M8 12.5h5.5",
  explore: "M2.5 2.5v11h11M5.5 10l2.5-3 2 1.5 3.5-4.5",
  dashboards: "M2.5 2.5h11v11h-11zM2.5 7h11M8 7v6.5",
  services: "M2.5 2.5h11v4.5h-11zM2.5 9h11v4.5h-11zM5 4.8h.6M5 11.3h.6",
  jobs: "M2.5 5.5h3v5h-3zM6.5 5.5h3v5h-3zM10.5 5.5h3v5h-3z",
  processes: "M2.5 6h4v4h-4zM9.5 2.5h4v4h-4zM9.5 9.5h4v4h-4zM6.5 8h1.5V4.5h1.5M8 8v3.5h1.5",
  customers: "M5.5 5.2a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M2.8 13.5c.6-2.8 2.6-4 5.2-4s4.6 1.2 5.2 4",
  search: "M2.8 7a4.2 4.2 0 1 0 8.4 0 4.2 4.2 0 1 0-8.4 0M10.2 10.2l3.3 3.3",
  chevron: "M4.5 6.5 8 10l3.5-3.5",
  chevronRight: "M6.5 4.5 10 8l-3.5 3.5",
  updown: "M5 6.2 8 3.2l3 3M5 9.8l3 3 3-3",
  close: "M4 4l8 8M12 4l-8 8",
  retry: "M13 8a5 5 0 1 1-1.6-3.7M13.2 2.5v2.8h-2.8",
  pause: "M5.5 3.5v9M10.5 3.5v9",
  play: "M5 3.2 12.5 8 5 12.8z",
  menu: "M2 5h12M2 11h12",
  more: "M3.5 8h.5M7.8 8h.5M12 8h.5",
  plus: "M8 3v10M3 8h10",
  check: "M3 8.5l3.2 3.2L13 4.8",
  warn: "M8 4v5M8 11.5v.6",
  deploy: "M8 13.5V3M4.5 6.5 8 3l3.5 3.5",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5",
  clock: "M2.5 8a5.5 5.5 0 1 0 11 0 5.5 5.5 0 1 0-11 0M8 5v3.2l2.2 1.3",
  copy: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
  undo: "M3 6h7a3.5 3.5 0 0 1 0 7H6M6 3 3 6l3 3",
  open: "M6.5 3h-3.5v10h10V9.5M9 2.8h4.2V7M13 3 7.5 8.5",
  zoom: "M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3",
  mark: "M4 13.5v-11h8l-2 3 2 3H4",
  spark: "M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3M4.2 4.2l1.8 1.8M10 10l1.8 1.8M11.8 4.2 10 6M6 10l-1.8 1.8",
  settings: "M2.5 5h6M11.5 5h2M8.5 3.5v3h3v-3zM2.5 11h2M7.5 11h6M4.5 9.5v3h3v-3z",
  drag: "M6 4h.5M10 4h.5M6 8h.5M10 8h.5M6 12h.5M10 12h.5",
  lock: "M3.5 7.5h9v6h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5",
  worker: "M3.5 3.5h9v9h-9zM6.5 6.5h3v3h-3zM6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2",
  move: "M2.5 8h9M8.5 5l3 3-3 3",
  arrowUp: "M8 13V3.5M4.5 7 8 3.5 11.5 7",
  arrowDown: "M8 3v9.5M4.5 9 8 12.5 11.5 9",
  back: "M13 8H3.5M7 4.5 3.5 8 7 11.5",
  filter: "M2.5 4h11M4.5 8h7M6.5 12h3",
};

export type IconName = keyof typeof PATHS;

/** Always beside a word, or inside a control that has a label: an icon alone says nothing to a screen reader. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const dots = name === "more" || name === "drag";
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={dots ? 1.8 : 1.25} strokeLinecap={dots ? "square" : "butt"} aria-hidden="true" style={{ flex: "none" }}>
      <path d={PATHS[name]} />
    </svg>
  );
}
