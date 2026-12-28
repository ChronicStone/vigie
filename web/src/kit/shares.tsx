import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Read, Recorded } from "./ident.tsx";
import blocks from "./blocks.module.css";
import { blocksOf } from "./blocks.ts";
import css from "./shares.module.css";

/** One part of a whole. `as`: what time is spent on has its own shade, the same in a bar, in a chart and in a trace. Left out: the shades of the data, in their order. */
export type Part = { id: string; label: string; value: number; as?: "code" | "database" | "provider" | "queue" | "cache" | /** To be seen, and not a failure. */ "warn" | /** The same at another time, behind the curve of a chart, or all the others. */ "before" | /** Wrong too, after the one that is read. */ "less" | /** Like it, without what is read. */ "other" | /** All that is left, on the ground. */ "rest"; bad?: boolean };
/** Shades that stay apart side by side, for parts that have none of their own. */
const DATA = [1, 2, 4, 7, 6, 5, 8, 3];
const shadeOf = ({ as, bad }: Pick<Part, "as" | "bad">, nth: number) => (bad ? "var(--k-bad)" : as === "before" ? "var(--k-muted)" : as === "less" ? "var(--k-bad-dim)" : as === "other" ? "var(--k-compare)" : as === "rest" ? "var(--k-data-7)" : as === "warn" ? "var(--k-warn)" : as ? `var(--k-step-${as})` : `var(--k-data-${DATA[nth % DATA.length]})`);

/**
 * What a whole is made of: where the time went, what the runs were. One bar, or one bar per row on the same scale: `of` is then the longest of them.
 * In blocks, and each part has at least one: under a hair it is not drawn. `format` says each one, for a screen reader and on hover.
 */
export function Shares({ parts, of, format, label }: { parts: readonly Part[]; /** The length of the whole column. Left out: this bar fills it. */ of?: number; format: (value: number) => string; label?: string }) {
  const whole = parts.reduce((sum, { value }) => sum + value, 0);
  if (whole <= 0) return <span className={css.shares} data-none="" />;
  const length = of === undefined ? 1 : whole / (of || 1);
  const upTo = (nth: number) => parts.slice(0, nth + 1).reduce((sum, { value }) => sum + value, 0) / whole;
  const drawn = parts.flatMap((part, nth) => (part.value / whole > 0.004 ? [{ to: upTo(nth) * Math.min(1, length), hue: shadeOf(part, nth) }] : []));
  const said = parts.filter(({ value }) => value > 0).map(({ label: name, value }) => `${name} ${format(value)}`).join(", ");
  return (
    <span className={`${css.shares} ${blocks.blocks}`} role="img" aria-label={label ? `${label}: ${said}` : said} title={said} data-comes="" data-cut={length > 1 || undefined} style={blocksOf(drawn)} />
  );
}

/** The longest fills the column. When a few go far beyond the others they are cut, so that the others can still be compared. */
export function longestOf(all: readonly number[]) {
  const sorted = all.toSorted((a, b) => b - a);
  const [first = 1] = sorted;
  const most = (sorted[Math.max(1, Math.floor(sorted.length / 8))] ?? first) * 1.25;
  return first > most * 2.4 ? most : first;
}

/** What each shade is. With `onPick` each one can be taken off the drawing, and put back. Where there is no room it leaves: each mark says its own name. In the head of a column it has one line: when the names do not fit, `else` stands there, whole. */
export function Legend({ of, off, onPick, else: word }: { /** One word for all of them: "Time". */ else?: string; of: readonly (Pick<Part, "id" | "label" | "as" | "bad"> & { /** How much of it. */ says?: ReactNode; /** After it, quiet: "73%". */ also?: string; /** The field whose value it is. */ field?: string })[]; off?: ReadonlySet<string>; onPick?: (id: string) => void }) {
  const place = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const all = place.current;
    if (!all) return;
    const names = all.firstElementChild as HTMLElement;
    const seen = new ResizeObserver(() => setShort(names.offsetWidth > all.clientWidth));
    seen.observe(all);
    seen.observe(names);
    return () => seen.disconnect();
  }, [word]);
  const drawn = (
    <span className={css.legend} data-legend="">
      {of.map((part, nth) => {
        const inside = <><i style={{ "--shade": shadeOf(part, nth) } as CSSProperties} aria-hidden="true" /><span>{part.field === undefined ? <Read>{part.label}</Read> : <Recorded name={part.field}>{part.label}</Recorded>}</span>{part.says && <b>{part.says}{part.also && <small>{part.also}</small>}</b>}</>;
        return onPick ? <button key={part.id} type="button" aria-pressed={!off?.has(part.id)} onClick={() => onPick(part.id)}>{inside}</button> : <span key={part.id}>{inside}</span>;
      })}
    </span>
  );
  return word === undefined ? drawn : <span ref={place} className={css.fits} data-fits={short ? "no" : ""}>{drawn}{short && <span>{word}</span>}</span>;
}
