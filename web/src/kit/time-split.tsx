import { length } from "@web/lib/say.ts";
import { Hole } from "./arrive.tsx";
import { nameIn } from "./ident.tsx";
import css from "./time-split.module.css";
import { Amount } from "./unit.tsx";

/** What time went to. `kind` gives its hue, the one it has in a trace. */
export interface TimePart { name: string; kind: "code" | "provider" | "database" | "cache" | "queue" | "model"; ms: number; /** "3,204 queries, 3,118 the same" */ what?: string; /** All of it failed. */ bad?: boolean }

const ROWS = 3;
/** The longest ones, and in the last line all that is left. */
export function gathered(parts: readonly TimePart[]): readonly TimePart[] {
  const sorted = parts.filter(({ ms }) => ms > 0).toSorted((a, b) => b.ms - a.ms);
  if (sorted.length <= ROWS) return sorted;
  const rest = sorted.slice(ROWS - 1);
  const names = rest.slice(0, 2).map(({ name }) => (name === "Own code" || name === "Cache" || name === "Database" ? name.toLowerCase() : name));
  return [...sorted.slice(0, ROWS - 1), { name: "The rest", kind: "code", ms: rest.reduce((sum, { ms }) => sum + ms, 0), what: `${names.join(", ")}${rest.length > 2 ? ` and ${rest.length - 2} more` : ""}` }];
}

/** Where a time went: one bar shared out, and its three largest parts with what they took. As high as its rows, and for thirty parts there are three. Parts that ran side by side share the bar, and each row says its own time. */
export function TimeSplit({ parts, waiting }: { parts?: readonly TimePart[]; /** How many rows to leave room for, when that is known. */ waiting?: boolean | number }) {
  const shown = parts && gathered(parts);
  return (
    <div data-piece="time-split" className={css.split} aria-busy={Boolean(waiting) || undefined}>
      <span className={css.bar} aria-hidden="true">{!shown ? <Hole w="100%" /> : shown.map(({ name, kind, ms, bad }) => <i key={name} data-kind={kind} data-bad={bad || undefined} style={{ flexGrow: ms }} />)}</span>
      <ul>
        {shown ? shown.map(({ name, kind, ms, what, bad }) => <li key={name}><i data-kind={kind} data-bad={bad || undefined} /><span>{nameIn(name)}</span><small>{nameIn(what)}</small><b><Amount>{length(ms)}</Amount></b></li>)
          : [120, 72, 88].slice(0, typeof waiting === "number" ? waiting : ROWS).map((w) => <li key={w}><i /><span><Hole w={w} /></span><small /><b><Hole w={44} /></b></li>)}
      </ul>
    </div>
  );
}
