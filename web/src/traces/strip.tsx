import { use, useEffect, useRef, type ReactNode } from "react";
import type { TracePage } from "@server/api/trace-page.ts";
import * as say from "@web/lib/say.ts";
import { Amount, Hole, keepTime, lastTime, Legend, Name, Shares } from "../kit/index.ts";
import { Awaited } from "../kit/answer.ts";
import { Light } from "../kit/arrive.tsx";
import { useNarrow } from "../kit/media.ts";
import { partsOf, type Family } from "./reading.ts";
import css from "./trace.module.css";

/** What the next wait keeps of the strip: which facts, how many kinds of steps, and how many letters are said of each, then beside it. */
export type StripShape = { facts: string[]; parts: number; letters?: (readonly [said: number, also: number])[] };
export const shapeOf = (trace: TracePage): StripShape => ({ facts: ["Duration", trace.usual && "Usual", "Started", trace.version && "Release"].filter((fact): fact is string => Boolean(fact)), parts: partsOf(trace).length, letters: partsOf(trace).map(({ label, value, also }, _, all) => [`${label}${say.length(value)}`.length, all.length > 4 ? 0 : (also?.length ?? 0)] as const) });
/** About as wide as what will stand there. */
const WIDE: Record<string, number> = { Duration: 64, Usual: 64, Started: 132, Release: 76 };

/** How wide each kind of step stood in the last strip: a few px decide whether they take a second line. */
const stood = (narrow: boolean) => `strip of a trace${narrow ? " on a phone" : ""}`;

const Fact = ({ name, of, children }: { name: string; of?: string | false; children: ReactNode }) => <div data-of={name}><dt>{name}{of && ` ${of}`}</dt><dd>{children}</dd></div>;

/** What is known of a trace, on one line: how long it took and how long it usually takes, when, in which release, then what its time was spent on. A press on a kind keeps its steps. On a copy nothing is pressed. */
export function Strip({ trace, kind, onKind }: { trace: TracePage; kind?: Family | null; onKind?: (kind: Family) => void }) {
  const parts = partsOf(trace);
  const narrow = useNarrow();
  const made = useRef<HTMLDivElement>(null);
  useEffect(() => { if (made.current) keepTime(stood(narrow), [...made.current.querySelectorAll<HTMLElement>("[data-legend] > *")].map((one) => Math.ceil(one.offsetWidth))); }, [trace, narrow]);
  return (
    <div className={css.strip}>
      <dl>
        <Fact name="Duration">{say.length(trace.took || trace.lasted) && <Amount>{say.length(trace.took || trace.lasted)}</Amount>}</Fact>
        {trace.usual && <Fact name="Usual"><Amount>{say.length(trace.usual.ms)}</Amount></Fact>}
        <Fact name="Started" of={narrow && say.day(trace.at)}><time dateTime={new Date(trace.at).toISOString()}>{say.clock(trace.at, "second")}</time>{!narrow && <> <small>{say.day(trace.at)}</small></>}</Fact>
        {trace.version && <Fact name="Release"><Name bare plain={!onKind} of={{ is: "release", name: trace.version }} /></Fact>}
      </dl>
      {parts.length > 0 && (
        <div ref={made} className={css.made}>
          <Legend of={parts.map(({ id, label, as, value, also }) => ({ id, label, as, says: <Amount>{say.length(value)}</Amount>, also: parts.length > 4 ? undefined : also }))} off={kind ? new Set(parts.flatMap(({ id }) => (id === kind ? [] : [id]))) : undefined} onPick={onKind && ((id) => onKind(id as Family))} />
          <Shares label="Where the time went" parts={parts} format={say.length} />
        </div>
      )}
    </div>
  );
}
export function StripToCome({ facts, parts, letters = [] }: StripShape) {
  const narrow = useNarrow();
  const wide = ([said, also]: readonly [number, number] = [13, 0]) => 24 + 7 * said + (also && !narrow ? 8 + 7 * also : 0);
  const last = lastTime<number[]>(stood(narrow));
  const { trouble } = use(Awaited);
  return (
    <div className={css.strip} aria-busy="true">
      {/* Nothing answers: it is said over this strip, before any other place. */}
      {trouble && <span className={css.says}><Light rank={0} /></span>}
      <dl>{facts.map((name) => <Fact key={name} name={name}><Hole w={narrow ? (name === "Started" ? 84 : 56) : WIDE[name]!} as="figure" /></Fact>)}</dl>
      {parts > 0 && <div className={css.made}><span className={css.holes}>{Array.from({ length: parts }, (_, i) => <span key={i}><Hole w={last?.length === parts ? last[i]! : wide(letters[i])} /></span>)}</span><Hole w="100%" as="bar" /></div>}
    </div>
  );
}
