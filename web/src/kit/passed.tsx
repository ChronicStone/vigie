import { Fragment, useState } from "react";
import { clock, count, day } from "@web/lib/say.ts";
import css from "./passed.module.css";

/** One step of what a thing went through. `more`: what it says beside its first words. */
export interface Passing { at: number; says: string; more?: string; bad?: boolean; warn?: boolean; good?: boolean }
export type PassedOf = { /** How many there were. */ of: number; /** The first ones, then the last ones. */ rows: readonly Passing[]; /** It is drawn above, and here it is only counted. */ isAbove?: boolean };
/** Over this many, the first and the last are read and the others wait behind a press. */
const [MOST, ENDS] = [12, 5];
const SECOND = 1000;
/** No finer than what tells one from the next. */
function finest(rows: readonly Passing[]) {
  const alike = (by: number) => rows.some(({ at }, i) => i > 0 && Math.floor(at / by) === Math.floor(rows[i - 1]!.at / by));
  return !alike(60 * SECOND) ? "minute" as const : !alike(SECOND) ? "second" as const : "thousandth" as const;
}

/** What happened to it, one line for each: the day once, the time, a square, and its words. `day`: when all this is read from, and a story of that one day does not say it. `ends`: how the thing goes now, on its last square. */
export function Passed({ label, passed: { of, rows }, on, ends }: { label: string; passed: PassedOf; on?: number; ends?: "good" | "bad" }) {
  const [isWhole, setWhole] = useState(false);
  const fine = finest(rows);
  const dated = on === undefined || rows.some(({ at }) => day(at) !== day(on));
  const cut = of > MOST && !isWhole;
  const line = (one: Passing, i: number) => {
    const isLast = i === rows.length - 1;
    const before = cut && i === rows.length - ENDS ? undefined : rows[i - 1];
    return (
      <li key={i} data-is={one.bad ? "bad" : one.warn ? "warn" : isLast && ends ? ends : one.good ? "good" : undefined}>
        {dated && <span>{(!before || day(before.at) !== day(one.at)) && day(one.at)}</span>}
        <time dateTime={new Date(one.at).toISOString()}>{clock(one.at, fine)}</time><i /><b>{one.says}{one.more && <small>{one.more}</small>}</b>
      </li>
    );
  };
  // Of a very long one only its two ends are here.
  const [left, gap] = [of - 2 * ENDS, of > rows.length ? rows.length - ENDS : -1];
  const between = (says: string) => <>{dated && <span />}<span /><i data-none="" /><button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>{says}</button></>;
  return (
    <ol data-piece="passed" className={css.passed} data-dated={dated || undefined} aria-label={label}>
      {cut ? <>{rows.slice(0, ENDS).map(line)}<li data-between="">{between(`+ ${count(left)}`)}</li>{rows.slice(-ENDS).map((one, i) => line(one, rows.length - ENDS + i))}</>
        : rows.map((one, i) => <Fragment key={i}>{i === gap && <li data-between="">{dated && <span />}<span /><i data-none="" /><small>{`${count(of - rows.length)} more are in the JSON`}</small></li>}{line(one, i)}</Fragment>)}
      {isWhole && of > MOST && <li data-between="">{between("Show less")}</li>}
    </ol>
  );
}
