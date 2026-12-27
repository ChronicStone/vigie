import type { ReleaseRow } from "@server/api/releases.ts";
import css from "./around.module.css";

const sum = (part: ReleaseRow["around"]) => part.reduce<number>((all, n) => all + (n ?? 0), 0);
/** The calls that failed, an hour before a release and an hour after. What is still to come is left empty. */
export function AroundBars({ around, broke, now }: Pick<ReleaseRow, "around" | "broke" | "now">) {
  const top = Math.max(6, ...around.map((n) => n ?? 0));
  const half = around.length / 2;
  const isWorse = (n: number | null, at: number) => (broke > 0 && at >= half && Boolean(n)) || undefined;
  return (
    <span className={css.around} role="img" aria-label={`${sum(around.slice(0, half))} requests failed in the hour before, ${sum(around.slice(half))} in the hour after`}>
      {around.map((n, at) => <i key={at} data-out={at === half || undefined} data-worse={isWorse(n, at)} data-bad={(now && isWorse(n, at)) || undefined}>{n !== null && <b style={{ height: `${(n / top) * 100}%` }} />}</i>)}
    </span>
  );
}
