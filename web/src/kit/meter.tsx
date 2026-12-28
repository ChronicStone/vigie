import type { CSSProperties } from "react";
import { count } from "../lib/say.ts";
import { block } from "./blocks.ts";
import type { Tone } from "./chart/chart.tsx";
import { hueOf } from "./chart/tone.ts";
import css from "./meter.module.css";

/** So many go on the next line together. */
const LINE = 8;
type State = "good" | "bad" | "held" | "stopped" | "off";
/** How each is drawn: whole, or only its edge. */
const SQUARE: Record<State, (x: number, y: number) => string> = { good: (x, y) => block(x, y, 7, 7), bad: (x, y) => block(x, y, 7, 7), held: edge, stopped: edge, off: edge };
function edge(x: number, y: number) { return `M${x + 0.5} ${y + 0.5}h6v6h-6z`; }
/** Squares in a row, one path for each colour. */
export function Pips({ of, goesOn }: { of: readonly State[]; /** Others follow it. */ goesOn?: boolean }) {
  return (
    <svg className={css.pips} width={of.length * 10 - (goesOn ? 0 : 3)} height={7} aria-hidden="true">
      {(["good", "bad", "held", "stopped", "off"] as const).map((is) => of.includes(is) && <path key={is} data-is={is} d={of.map((one, i) => (one === is ? SQUARE[is](i * 10, 0) : "")).join("")} />)}
    </svg>
  );
}

/** One square for one thing: eight slots, seven days, three tries of five. good: it is there or it went well. off: it is not. held: it waits. stopped: it waits, and nothing moves. Red only for what is wrong now. More than `most`: the first of them, and "+376". Where they have no room on one line they go on the next. */
export function Squares({ of, says, isSaid, most = 48, many = of.length }: { of: readonly (boolean | State)[]; most?: number; /** How many there are, when `of` is only the first of them. */ many?: number; /** The same in words, for who cannot see it and on hover: "6 of 8 slots". */ says: string; /** The words stand beside it. */ isSaid?: boolean }) {
  const all = of.map((one) => (one === true ? "good" : one === false ? "off" : one));
  const over = Math.max(0, many - most);
  const shown = all.slice(0, most);
  return <span className={css.squares} role="img" aria-label={says} title={says}><span>{Array.from({ length: Math.ceil(shown.length / LINE) }, (_, i) => <Pips key={i} of={shown.slice(i * LINE, (i + 1) * LINE)} goesOn={(i + 1) * LINE < shown.length} />)}</span>{isSaid ? says : over > 0 && `+${count(over)}`}</span>;
}

/** Where every limit of a column stands: what is over it has room to show by how much. */
const ALIGNED = 0.77;
/**
 * How much of what is allowed: 6 of 8 slots, 409 ms where the limit is 300. The same picture everywhere: a bar, a tick at the limit, and red once it is crossed.
 * `of`: the end of the bar. Left out, it is the furthest of the others, with a little air after it. `under`: the limit is a least, and it is crossed from above. `usual`: where it stands on other days, a fainter tick.
 * `aligned`: in a column of them, each limit stands under the one above, so that how close each one is can be compared.
 */
export function Meter({ value, of, limit, usual, under, bad, tone, aligned, label }: { value: number; of?: number; limit?: number; usual?: number; under?: boolean; bad?: boolean; /** Of the line it stands for in a chart. */ tone?: Tone; aligned?: boolean; label: string }) {
  const end = aligned && limit ? limit / ALIGNED : of ?? (Math.max(value, limit ?? 0, usual ?? 0) * (limit === undefined || value > limit ? 1 : 1.12) || 1);
  const at = (one: number) => `${Math.min(100, Math.max(0, (one / (end || 1)) * 100))}%`;
  const crossed = bad ?? (limit !== undefined && (under ? value < limit : value > limit));
  const fill = crossed ? "var(--k-bad)" : `var(--on, ${hueOf(tone ?? 1)})`;
  const cells = !crossed || limit === undefined ? { "--near": fill, "--far": fill, "--first": at(value), "--last": at(value) } : { "--near": value > limit ? "var(--k-bad-dim)" : fill, "--far": value > limit ? fill : "var(--k-bad-dim)", "--first": at(Math.min(value, limit)), "--last": at(Math.max(value, limit)) };
  return (
    <span className={css.meter} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={end} aria-valuenow={Math.min(value, end)} style={{ ...cells, "--least": value > 0 ? "var(--cell)" : "0px" } as CSSProperties}>
      {usual !== undefined && <i data-usual="" style={{ left: `round(${at(usual)}, var(--cell))` }} />}
      {limit !== undefined && <i style={{ left: `round(${at(limit)}, var(--cell))` }} />}
    </span>
  );
}
