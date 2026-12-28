import { useRef, type CSSProperties } from "react";
import { useArrival } from "./arrive.tsx";
import { block } from "./blocks.ts";
import css from "./bars.module.css";

const [STEP, WIDE, HIGH] = [12, 9, 100];
const TO_COME = Array.from({ length: 28 }, () => 0);

/** How much, over the period, across a whole row of a list: a bar for each moment, on one line. `bad`: how many of each went wrong, from the line up. About thirty moments, `narrowed` says how. `low`: as a second line of words is, sixty moments at most, and each empty one keeps a mark. */
export function Bars({ values = TO_COME, bad, low, waiting = false }: { values?: readonly number[]; bad?: readonly number[]; low?: boolean; waiting?: boolean }) {
  const place = useRef<HTMLSpanElement>(null);
  useArrival(place, { waiting });
  const top = Math.max(...values) || 1;
  const least = low ? 34 : 8;
  const high = (n: number) => (n > 0 ? Math.max(least, (n / top) * HIGH) : 0);
  const draw = (from: (i: number) => number, to: (i: number) => number) => values.map((_, i) => (to(i) > from(i) ? block(i * STEP, HIGH - to(i), WIDE, to(i) - from(i)) : "")).join("");
  const wrong = (i: number) => high(Math.min(values[i]!, bad?.[i] ?? 0));
  return (
    <span ref={place} className={css.bars} data-low={low || undefined} data-wait={waiting ? "" : undefined} aria-hidden="true">
      <svg data-comes="up" viewBox={`0 0 ${values.length * STEP - STEP + WIDE} ${HIGH}`} preserveAspectRatio="none">
        {low && <path data-none="" d={values.map((n, i) => (n > 0 ? "" : block(i * STEP, HIGH - 20, WIDE, 20))).join("")} />}
        <path d={draw(wrong, (i) => high(values[i]!))} />
        {bad && <path data-bad="" d={draw(() => 0, wrong)} />}
      </svg>
    </span>
  );
}

const long = (n: number, of: number) => ({ "--long": `${Math.min(100, (n / (of || 1)) * 100)}%` }) as CSSProperties;

/** How long it took before, over how long since: two bars from one edge. `of`: the longest of its list. */
export const Sides = ({ before, after, of, bad }: { before: number | null; after: number | null; of: number; bad?: boolean }) => (
  <span className={css.sides} data-bad={bad || undefined} aria-hidden="true"><i style={long(before ?? 0, of)} /><i style={long(after ?? 0, of)} /></span>
);
