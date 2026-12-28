import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { roundTimes } from "../lib/bars.ts";
import { Go } from "../lib/go.tsx";
import type { Address } from "../lib/subject.ts";
import { Hole, keepTime, lastTime, Light, useArrival } from "./arrive.tsx";
import { block } from "./blocks.ts";
import { nameIn } from "./ident.tsx";
import { usePopups } from "./later.ts";
import { PixelIcon, type Kind } from "./pixel.tsx";
import { Empty } from "./states.tsx";
import { useOneStop } from "./stop.ts";
import css from "./time-lanes.module.css";
import { withUnit } from "./unit.tsx";

/** One call, or `times` that ran together or too close to be told apart: they have a name when it is the same for all. */
type Bar = { step: string; at: number; took: number; /** On the clock, without the pauses that are too short to be seen. */ spent: number; name: string; times: number; bad: boolean; longest: boolean };
type Lane = { id: string; kind: "code" | "database" | "provider" | "model" | "cache" | "queue" | "page"; name: string; /** How often it was asked. None for the code itself. */ times: number; /** On the clock. */ took: number; bad: boolean; bars: readonly Bar[] };
type Known = { /** Whose times these are, for who cannot see them: "Slowest request". */ label: string };
type Props = Known & ({ waiting: true } | {
  waiting?: false;
  /** Which one it is, over the names: "Slowest", when it was and what it answered. */
  about: ReactNode;
  /** null: it is no longer kept. */
  of: { lasted: number; lanes: readonly Lane[]; more: number } | null;
  format: (took: number) => string;
  /** "4 calls", "31 queries". */
  many: (times: number, kind: Lane["kind"]) => string;
  /** Where a step is read. */
  open: (step: string) => Address;
});

const ICON: Record<Lane["kind"], Kind> = { code: "steps", database: "database", provider: "provider", model: "agent", cache: "cache", queue: "queue", page: "browser" };
const HUE: Record<Lane["kind"], string> = { code: "code", database: "database", provider: "provider", model: "provider", cache: "cache", queue: "queue", page: "database" };
/** Under this part of the whole a bar has no room for a word: it is drawn in one path with the others of its lane. */
const THIN = 1 / 100;
/** How far from a bar a hand still takes it, in pixels. */
const NEAR = 6;
/** Lanes that wait on a first visit: the code, its database, its cache and a provider. After it, as many as last time. */
const FIRST = 4;

/** What one call waited for, on one scale of time: a lane for each thing, however often it was asked, the longest first, and one for the code between. The longest call of all is white, and one that failed is in the red. A press opens its trace on that call. */
export function TimeLanes(props: Props) {
  const place = useRef<HTMLDivElement>(null);
  const there = props.waiting ? undefined : props;
  const of = there?.of;
  useArrival(place, { waiting: !there });
  const keys = useOneStop(place);
  const known = `time lanes ${props.label}`;
  const rows = of ? of.lanes.length + (of.more ? 1 : 0) : undefined;
  useEffect(() => { if (rows) keepTime(known, rows); }, [known, rows]);
  // One that is gone keeps the height of the others, so that a list over it never moves.
  const last = lastTime(known) ?? FIRST;
  if (there && !of) return <div className={css.gone} style={{ "--rows": last } as CSSProperties}><Empty kind="traces">Trace not kept any more</Empty></div>;
  const ticks = of ? roundTimes(of.lasted) : [];
  const at = (time: number) => `${(time / (of?.lasted || 1)) * 100}%`;
  return (
    <div ref={place} data-piece="time-lanes" className={css.lanes} role="group" aria-label={props.label} aria-busy={!there || undefined} {...keys}>
      <div className={css.head}>
        <span className={css.about}>{there ? there.about : <><Hole w={48} /><Hole w={58} /></>}</span>
        <span className={css.scale} aria-hidden="true">{ticks.map(({ at: time, says }) => <em key={says} style={{ left: at(time) }} data-end={time === 0 ? "first" : time > of!.lasted * 0.96 ? "last" : undefined}>{says}</em>)}</span>
        <b className={css.took}>{of ? withUnit(there!.format(of.lasted)) : <Hole w={48} />}</b>
      </div>
      <div className={css.body}>
        <span className={css.lines} aria-hidden="true">{ticks.map(({ at: time }) => <u key={time} style={{ left: at(time) }} />)}{!there && <Light rank={1} />}</span>
        {of ? of.lanes.map((lane) => <OneLane key={lane.id} lane={lane} whole={of.lasted} {...there!} />) : Array.from({ length: last }, (_, i) => (
          <div key={i} className={css.lane} data-wait="" aria-hidden="true"><span className={css.name}><Hole w={12} /><Hole w={[62, 88, 74, 54][i % 4]!} /></span><span className={css.track} /><b className={css.took}><Hole w={44} /></b></div>
        ))}
        {of && of.more > 0 && <div className={css.rest}><span className={css.name}><small>{of.more} more</small></span></div>}
      </div>
    </div>
  );
}

/** Many short calls in one bar left pauses in it that are too short to be seen: it is as pale as they are long, in three steps. */
const fullness = ({ spent, took }: Bar) => { const full = spent / (took || 1); return full > 0.75 ? 100 : full > 0.35 ? 75 : 55; };
const fullOf = (one: Bar) => ({ "--full": `${fullness(one)}%` }) as CSSProperties;
const looks = (one: Bar) => (one.bad ? "bad" : one.longest ? "longest" : `${fullness(one)}`);

function OneLane({ lane: { kind, name, times, took, bars }, whole, format, many, open }: { lane: Lane; whole: number } & Extract<Props, { of: unknown }>) {
  const parts = usePopups();
  const [under, setUnder] = useState<Bar>();
  const [spot, setSpot] = useState<HTMLElement | null>(null);
  const [isRead, setRead] = useState(false);
  const longest = bars.reduce((most, one) => (one.took > most.took ? one : most));
  /** The bar under the hand, or the nearest to it. */
  const point = ({ currentTarget, clientX, pointerType, type }: PointerEvent<HTMLElement>) => {
    const box = currentTarget.querySelector(`.${css.track}`)!.getBoundingClientRect();
    const [time, near] = [((clientX - box.left) / box.width) * whole, (NEAR / box.width) * whole];
    const far = (one: Bar) => Math.max(one.at - time, time - one.at - one.took, 0);
    const found = bars.reduce<Bar | undefined>((best, one) => (far(one) <= near && (!best || far(one) < far(best)) ? one : best), undefined);
    setUnder(found);
    setRead(pointerType === "mouse" && type === "pointermove");
  };
  const left = (one: Bar) => `${(one.at / whole) * 100}%`;
  const [wide, thin] = [bars.filter((one) => one.took >= whole * THIN), bars.filter((one) => one.took < whole * THIN)];
  const drawn = (of: readonly Bar[]) => of.map((one) => block((one.at / whole) * 1000, 0, (one.took / whole) * 1000, 1)).join("");
  const said = times ? many(times, kind) : "";
  const { to, search } = open((under ?? longest).step);
  return (
    <Go className={css.lane} to={to} search={search} data-press="" data-kind={kind} style={{ "--hue": `var(--k-step-${HUE[kind]})` } as CSSProperties} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setUnder(undefined)}>
      <span className={css.name}><PixelIcon kind={ICON[kind]} size={14.4} plain /><b>{nameIn(name)}</b>{said && <small>{said}</small>}</span>
      <span className={css.track} aria-hidden="true">
        {thin.length > 0 && (
          <svg viewBox="0 0 1000 1" preserveAspectRatio="none" data-comes="" aria-hidden="true">
            {[...Map.groupBy(thin, looks)].map(([look, all]) => <path key={look} data-look={look} style={fullOf(all[0]!)} d={drawn(all)} />)}
          </svg>
        )}
        {wide.map((one) => (
          // The code itself is one step, in as many bars as there were calls between.
          <i key={`${one.step} ${one.at}`} data-comes="along" data-look={looks(one)} style={{ ...fullOf(one), left: left(one), width: `${(one.took / whole) * 100}%` }}>
            {/* What has no room goes on a second line, which nobody sees: first the name, then the time. */}
            {(kind !== "code" || bars.length === 1) && <><s /><b>{withUnit(format(one.spent))}</b>{one.name && <em>{nameIn(one.name)}</em>}</>}
          </i>
        ))}
        {under && isRead && <u ref={setSpot} key={under.step} className={css.spot} style={{ left: left(under), width: `${(under.took / whole) * 100}%` }} />}
      </span>
      <b className={css.took}>{withUnit(format(took))}</b>
      {parts && spot && under && isRead && <parts.Tooltip over={spot}>{[under.name || name, under.times > 1 && kind !== "code" && many(under.times, kind), format(under.spent), `at ${format(under.at)}`].filter(Boolean).join("  ")}</parts.Tooltip>}
    </Go>
  );
}
