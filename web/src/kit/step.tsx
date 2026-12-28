import { useRef, type CSSProperties } from "react";
import { useArrival, Wire, type Course } from "./arrive.tsx";
import { block, stack } from "./blocks.ts";
import css from "./step.module.css";
import { stepPath, thin } from "./step.ts";

type Values = readonly (number | null)[];

/**
 * The live curve of a block, stepped, from edge to edge under its figure. It has no axis: the figure says how much. It takes the colour of its block.
 * `behind` is drawn first, blue: finished work behind what failed. `waiting`: its values are not here yet. Give all the values there are: it draws as many steps as can be told apart.
 */
export function StepArea({ values: given = NONE, behind: behindGiven, height = 56, max, waiting = false }: { values?: Values; behind?: Values; height?: number; /** The top of the scale, to compare two blocks or to leave air above a calm one. */ max?: number; waiting?: boolean }) {
  const place = useRef<HTMLSpanElement>(null);
  const [values, behind] = [thin(given, STEPS), behindGiven && thin(behindGiven, STEPS)];
  const top = max ?? (Math.max(0, ...[...values, ...(behind ?? [])].filter((value) => value !== null)) * 1.12 || 1);
  useArrival(place, { waiting, course: () => courseOf(values, top) });
  return (
    <span ref={place} data-piece="area" className={css.step} data-edge="" style={{ "--tall": `${height}px` } as CSSProperties} aria-hidden="true">
      {waiting ? <Wire /> : values.length > 0 && values.every((value) => value === 0) ? <span className={css.none} /> : (
        <svg data-comes="curve" viewBox={`0 0 600 ${height}`} preserveAspectRatio="none">
          {behind && <Area values={behind} top={top} height={height} isBehind />}
          <Area values={values} top={top} height={height} />
        </svg>
      )}
    </span>
  );
}

const NONE: Values = [];
const STEPS = 60;
/** Its corners, as shares of its box. */
const courseOf = (values: Values, top: number): Course => values.flatMap((value, i) => { const y = 1 - Math.min(1, Math.max(0, value ?? 0) / top); return [[i / values.length, y], [(i + 1) / values.length, y]] as const; });

function Area({ values, top, height, isBehind }: { values: Values; top: number; height: number; isBehind?: boolean }) {
  const { line, rest, area } = stepPath(values, 600, height, top);
  return <g data-behind={isBehind || undefined}>{line && <path className={css.area} d={area} />}<path className={css.rest} d={rest} /><path className={css.line} d={line} /></g>;
}

/** How a level moved, in a row of a table: as many steps as so little room can show. */
export function Trend({ values }: { values: Values }) {
  return <span className={css.trend}><StepArea values={thin(values, 16)} height={22} /></span>;
}

/** How often, in a row of a table: a stack of blocks per moment. A moment without any keeps a mark, so the bars can be placed in time. */
export function MiniBars({ values, bad = false, quiet = false, counts = false, height = 18, waiting }: { values: readonly number[]; bad?: boolean; /** It is over: in grey. */ quiet?: boolean; /** One block is one of them, for as long as they have room: once is not as high as ten times. */ counts?: boolean; height?: number; waiting?: false } | { /** How many moments are to come. */ waiting: number; values?: undefined; bad?: boolean; quiet?: boolean; counts?: boolean; height?: number }) {
  const place = useRef<HTMLSpanElement>(null);
  useArrival(place, { waiting: Boolean(waiting) });
  if (values === undefined) return <span ref={place} className={css.mini} data-wait="" style={{ height }} aria-hidden="true"><Bars values={Array.from({ length: waiting }, () => 0)} height={height} /></span>;
  return <span ref={place} className={css.mini} style={{ height }} aria-hidden="true"><Bars values={values} bad={bad} quiet={quiet} counts={counts} height={height} /></span>;
}

function Bars({ values, bad, quiet, counts, height }: { values: readonly number[]; bad?: boolean; quiet?: boolean; counts?: boolean; height: number }) {
  const top = Math.max(...values, counts ? Math.floor((height + 1) / 4) : 0) || 1;
  return (
    <svg className={css.bars} data-comes="up" data-bad={bad || undefined} data-quiet={quiet || undefined} width={values.length * 5 - 1} height={height}>
      <path data-none="" d={values.map((value, i) => (value === 0 ? block(i * 5, height - 2, 4, 2) : "")).join("")} />
      <path d={values.map((value, i) => stack(i * 5, height, value === 0 ? 0 : Math.max(1, Math.round((value / top) * Math.floor((height + 1) / 4))))).join("")} />
    </svg>
  );
}
