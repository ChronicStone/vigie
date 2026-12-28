import { useRef, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { useRender } from "@base-ui/react/use-render";
import { Hole, lastTime, Light, useArrival, useLastTime } from "./arrive.tsx";
import { block } from "./blocks.ts";
import type { Tone } from "./chart/chart.tsx";
import { hueOf } from "./chart/tone.ts";
import css from "./gauge.module.css";
import { nameIn } from "./ident.tsx";
import { withUnit } from "./unit.tsx";

/** How much of a room is taken, in as many cells as its width holds: at least one as soon as there is something, and none when there is nothing. Its words stand beside it. `size`: small in a row, tall on its own, wide when it is one of several colours. */
function Gauge({ part, size = "small", tone = 1 }: { /** From 0 to 1. Left out while it waits. */ part?: number; size?: "small" | "tall" | "wide"; tone?: Tone }) {
  return <span className={css.gauge} data-size={size} style={{ "--part": `${Math.min(1, part ?? 0) * 100}%`, "--least": part ? "var(--every)" : "0px", "--hue": hueOf(tone) } as CSSProperties} aria-hidden="true" />;
}

const [SQUARES, SIDE, EVERY] = [230, 13, 15.6];
/** As many in a narrow block as in a wide one, where they stand on fewer lines. */
const GRIDS = [23, 46];
type Holder = { name: string; /** Of the whole, from 0 to 1. */ part: number; says: string };
/** A whole disk in squares, and under it who fills it: what is Vigie's, what is of others, and the rest is free. Left out while they wait. */
export function DiskSquares({ own, other }: { own?: Holder; other?: Holder }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: !own });
  const least = ({ part }: Holder) => (part > 0 ? Math.max(1, Math.round(part * SQUARES)) : 0);
  const [mine, theirs] = [own ? least(own) : 0, other ? least(other) : 0];
  const drawn = (columns: number, from: number, to: number) => Array.from({ length: Math.max(0, Math.min(SQUARES, to) - from) }, (_, i) => block(((from + i) % columns) * EVERY, Math.floor((from + i) / columns) * EVERY, SIDE, SIDE)).join("");
  return (
    <div ref={place} data-piece="disk" className={css.disk} data-wait={own ? undefined : ""}>
      {GRIDS.map((columns) => (
        <svg key={columns} data-comes="" viewBox={`0 0 ${(columns - 1) * EVERY + SIDE} ${(SQUARES / columns - 1) * EVERY + SIDE}`} aria-hidden="true">
          <path data-is={own ? "free" : "waits"} d={drawn(columns, mine + theirs, SQUARES)} />
          <path data-is="other" d={drawn(columns, mine, mine + theirs)} />
          <path data-is="own" d={drawn(columns, 0, mine)} />
        </svg>
      ))}
      <p>{own && other ? [own, other].map(({ name, says }, i) => <span key={name}><i data-is={i ? "other" : "own"} aria-hidden="true" />{name}<b>{says}</b></span>) : <Hole w={160} />}</p>
    </div>
  );
}

/** One room of a block: how much it holds, and how full that makes it. `figure` is left out while it waits. */
export function Filled({ figure, label, aside, under, part, tone, bad, tall }: { figure?: string; /** After it: "of 452 GB". */ label?: string; /** At the end of its line: "20 MB a day". */ aside?: ReactNode; /** Under its cells, at the end. */ under?: ReactNode; part?: number; tone?: Tone; /** There is too little left. */ bad?: boolean; /** Several rooms side by side, each on its own scale: cells that are high and narrow. */ tall?: boolean }) {
  return (
    <div data-piece="filled" className={css.filled} data-tall={tall || undefined} data-bad={bad || undefined}>
      <p><b>{figure === undefined ? <Hole w={72} as="figure" /> : tall ? figure : withUnit(figure)}</b>{label && <span>{label}</span>}{aside && <small>{aside}</small>}</p>
      <Gauge size={tall ? "tall" : "wide"} part={part} tone={bad ? "bad" : tone} />
      {!tall && <small>{under}</small>}
    </div>
  );
}

export interface Counted { id: string; name: string; /** It is written in code: a field, a route, a file. */ code?: boolean; /** What it is, quiet. */ kind?: string; /** What it is, is wrong. */ bad?: boolean; /** How many. */ n?: string; /** Of the longest of them, from 0 to 1. */ part?: number; open?: ReactElement | (() => void) }
const press = (open: NonNullable<Counted["open"]>) => (typeof open === "function" ? <button type="button" onClick={open} /> : open);
function Name({ open, code, isFile, children }: { open: Counted["open"]; code?: boolean; /** Its folder comes first, quiet. */ isFile?: boolean; children: string }) {
  const at = isFile ? children.lastIndexOf("/") + 1 : 0;
  return useRender({ render: open ? press(open) : <span />, props: { className: css.name, "data-code": code || undefined, title: children, children: code ? <>{at > 0 && <i>{children.slice(0, at)}</i>}{children.slice(at)}</> : nameIn(children) } });
}

/** A list of what is counted: its name, what it is, how much against the longest, how many. `gauges`: each has its cells, in a wide block. `fine`: only a name and what it holds, close to one another. */
export function Counts({ label, rows, gauges, fine }: { label: string; /** Undefined while it waits: as many as the last time. */ rows: readonly Counted[] | undefined; gauges?: boolean; fine?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  useArrival(list, { waiting: !rows });
  useLastTime(`counts ${label}`, rows?.length);
  const row = (key: string, inside: ReactNode, waits?: boolean) => <li key={key} data-comes={waits ? undefined : ""} data-wait={waits ? "" : undefined} aria-hidden={waits || undefined}>{inside}</li>;
  return (
    <ul ref={list} data-piece="counts" className={css.counts} data-gauges={gauges || undefined} data-fine={fine || undefined} aria-label={label} aria-busy={!rows || undefined}>
      {!rows && <Light rank={1} />}
      {!rows && Array.from({ length: Math.max(1, lastTime<number>(`counts ${label}`) ?? 3) }, (_, i) => row(String(i), <><span className={css.name}><Hole w={96 + ((i * 47) % 83)} /></span><span className={css.kind}><Hole w={52} /></span>{gauges && <Gauge />}{!fine && <b><Hole w={36} /></b>}</>, true))}
      {rows?.map(({ id, name, code, kind, bad, n, part, open }) => row(id, <><Name open={open} code={code} isFile={fine}>{name}</Name><span className={css.kind} data-bad={bad || undefined}>{kind && nameIn(kind)}</span>{gauges && <Gauge part={part} />}{n !== undefined && <b data-none={n === "0" || undefined}>{n}</b>}</>))}
    </ul>
  );
}
