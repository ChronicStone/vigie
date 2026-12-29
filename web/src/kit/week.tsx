import { useRef, type ReactNode } from "react";
import { count } from "../lib/say.ts";
import { Hole, useArrival } from "./arrive.tsx";
import { block } from "./blocks.ts";
import css from "./week.module.css";

const [DAYS, GAP] = [7, 2];
/** Beside a figure, and as what a block is about. */
const SIZES = { small: { rows: 5, wide: 10, tall: 7 }, main: { rows: 4, wide: 22, tall: 16 } };

/** How much of one thing in seven days, and on which of them: one cell for one of them while the busiest day has room for that, a share of that day after. `missed`: those that did not go, day by day, over the others. Without a value it waits. */
export function Week({ value, says, days, missed, bad, main }: { value?: number; /** "sent this week" */ says: ReactNode; /** The oldest first. */ days?: readonly number[]; missed?: readonly number[]; /** What is counted is wrong now. */ bad?: boolean; main?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: value === undefined });
  const { rows, wide, tall } = SIZES[main ? "main" : "small"];
  const all = Array.from({ length: DAYS }, (_, day) => ({ went: days?.[day] ?? 0, not: missed?.[day] ?? 0 }));
  const most = Math.max(...all.map(({ went, not }) => went + not));
  const cells = (some: number) => (most <= rows ? some : some && Math.max(1, Math.round((some / most) * rows)));
  const paths = { off: "", on: "", bad: "" };
  all.forEach(({ went, not }, day) => {
    const lit = cells(went + not);
    const from = lit - Math.min(lit, cells(not));
    for (let row = 0; row < rows; row++) paths[row >= lit ? "off" : row < from ? "on" : "bad"] += block(day * (wide + GAP), (rows - 1 - row) * (tall + GAP), wide, tall);
  });
  return (
    <div ref={place} data-piece="week" className={css.week} data-main={main || undefined} data-bad={bad || undefined} data-wait={value === undefined ? "" : undefined}>
      <p><b>{value === undefined ? <Hole w={32} as="figure" /> : count(value)}</b><span>{value === undefined ? <Hole w={96} /> : says}</span></p>
      <svg data-comes="up" width={DAYS * (wide + GAP) - GAP} height={rows * (tall + GAP) - GAP} role={days && "img"} aria-label={days && `Each day: ${all.map(({ went, not }) => count(went + not)).join(", ")}`} aria-hidden={!days || undefined}>
        {(["off", "on", "bad"] as const).map((is) => paths[is] && <path key={is} data-is={is} d={paths[is]} />)}
      </svg>
    </div>
  );
}
