import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Go } from "../lib/go.tsx";
import { count } from "../lib/say.ts";
import { type Subject, toOf } from "../lib/subject.ts";
import { Hole, keepTime, lastTime, onPage, useArrival, Wire } from "./arrive.tsx";
import { block, blocksOf, stack } from "./blocks.ts";
import blocks from "./blocks.module.css";
import type { Tone } from "./chart/chart.tsx";
import { clock } from "./chart/format.ts";
import { Ground } from "./chart/ground.tsx";
import { hueOf } from "./chart/marks.tsx";
import css from "./drawings.module.css";
import { Ends, Ident, Line, nameIn, Read } from "./ident.tsx";
import { asOf, statusInk } from "./names.ts";
import { PixelIcon, tinted, type Kind } from "./pixel.tsx";
import { useOneStop } from "./stop.ts";
import { withUnit } from "./unit.tsx";

const TO_COME = Array.from({ length: 8 }, () => "off" as const);
/** So many go on the next line together. */
const LINE = 8;
type State = "good" | "bad" | "held" | "stopped" | "off";
/** How each is drawn: whole, or only its edge. */
const SQUARE: Record<State, (x: number, y: number) => string> = { good: (x, y) => block(x, y, 7, 7), bad: (x, y) => block(x, y, 7, 7), held: edge, stopped: edge, off: edge };
function edge(x: number, y: number) { return `M${x + 0.5} ${y + 0.5}h6v6h-6z`; }
/** Squares in a row, one path for each colour. */
function Pips({ of, goesOn }: { of: readonly State[]; /** Others follow it. */ goesOn?: boolean }) {
  return (
    <svg className={css.pips} width={of.length * 10 - (goesOn ? 0 : 3)} height={7} aria-hidden="true">
      {(["good", "bad", "held", "stopped", "off"] as const).map((is) => of.includes(is) && <path key={is} data-is={is} d={of.map((one, i) => (one === is ? SQUARE[is](i * 10, 0) : "")).join("")} />)}
    </svg>
  );
}

/** A queue that does not move: who is in its way and why, then one square for each that waits. Without a name it is not known yet. */
export function Jam({ waiting, kind, name, why, opens }: { waiting: number; /** What it waits for. */ kind: Kind; name: string; /** "silent", "429, too fast" */ why: string; /** Who it is, where the page is not its own. */ opens?: Subject } | { waiting?: undefined; kind?: undefined; name?: undefined; why?: undefined; opens?: undefined }) {
  if (name === undefined) return <div data-piece="jam" className={css.jam} data-wait="" aria-hidden="true"><span><Hole w={156} /></span><Pips of={TO_COME} /></div>;
  const says = `${count(waiting)} waiting`;
  return (
    <div data-piece="jam" className={css.jam}>
      <span><PixelIcon kind={kind} bad />{opens ? <Go {...toOf(opens)}>{nameIn(name)}</Go> : <b>{nameIn(name)}</b>}<span title={why}>{why}</span><em>{says}</em></span>
      <Squares many={waiting} of={Array.from({ length: Math.min(waiting, 48) }, () => "stopped" as const)} says={`${says} for ${name}: ${why}`} />
    </div>
  );
}

export interface BeatRow { name: string; kind?: Kind; /** How much it did in each step, 0 to 1. null: it said nothing. */ beats: readonly (number | null)[]; /** On the right: "64 jobs/min", "silent 41 min". */ note: string; bad?: boolean }

/** Who answers and who stopped: one lane each, on one time. Where the beats end, the line of trouble starts. `waiting`: how many lanes are to come. */
export function Beats({ rows = [], from, to, now, waiting }: { rows: readonly BeatRow[]; from: number; to: number; /** `to` is this moment. */ now?: boolean; waiting?: undefined } | { waiting: number; rows?: undefined; from: number; to: number; now?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: waiting !== undefined });
  const known = onPage("beats");
  const named = waiting === undefined ? Math.min(280, Math.max(150, 24 + 8.4 * Math.max(0, ...rows.map(({ name }) => name.length)))) : (lastTime(known) ?? 150);
  useEffect(() => { if (waiting === undefined) keepTime(known, named); }, [waiting, known, named]);
  return (
    <div ref={place} data-piece="beats" className={css.beats} style={{ "--named": `${named}px` } as CSSProperties}>
      {Array.from({ length: waiting ?? 0 }, (_, i) => <div key={i} className={css.beat}><span className={css.named}><Hole w={96} /></span><span className={css.pulse}><Wire bottom={8} /></span><span className={css.note}><Hole w={64} /></span></div>)}
      {rows.map((row) => {
        return (
          <div key={row.name} className={css.beat}>
            <span className={css.named}>{<PixelIcon kind={row.kind ?? "worker"} bad={row.bad} />}<b data-line="" title={row.name}><Ends>{row.name}</Ends></b></span>
            <BeatLine beats={row.beats} bad={row.bad} />
            <span className={css.note} data-bad={row.bad || undefined}>{row.note}</span>
          </div>
        );
      })}
      <div className={css.hours} aria-hidden="true"><span>{clock.format(from)}</span><span>{clock.format((from + to) / 2)}</span><span data-now={now || undefined}>{now ? "Now" : clock.format(to)}</span></div>
    </div>
  );
}

const LANE = 90;
/** The signs of life of one of them, alone: in the lane of a Timeline, on the hours of what it did. One stack of blocks for each moment, the more it did the higher. null: none came. */
export function BeatLine({ beats: all, bad, wrong }: { beats: readonly (number | null)[]; bad?: boolean; /** Those in which it answered, and mostly to refuse. */ wrong?: readonly boolean[] }) {
  // So many that each can be seen where it is narrow: the most of those it stands for.
  const size = Math.max(1, Math.ceil(all.length / LANE));
  const count = Math.ceil(all.length / size);
  const beats = Array.from({ length: count }, (_, i) => { const some = all.slice(i * size, (i + 1) * size).filter((beat) => beat !== null); return some.length ? Math.max(...some) : null; });
  const stopped = bad ? beats.findLastIndex((beat) => beat !== null) + 1 : count;
  const draw = (isWrong: boolean) => beats.map((beat, i) => (beat && Boolean(wrong?.slice(i * size, (i + 1) * size).includes(true)) === isWrong ? stack(i * 10, 19, Math.max(2, Math.round(beat * 5)), 7) : "")).join("");
  return (
    <svg data-comes="curve" className={css.life} viewBox={`0 0 ${count * 10 - 3} 19`} preserveAspectRatio="none" aria-hidden="true">
      <path data-is="none" d={beats.map((beat, i) => (beat === null && i < stopped ? block(i * 10, 17, 7, 2) : "")).join("")} />
      <path data-is="quiet" d={beats.map((beat, i) => (beat === 0 ? block(i * 10, 17, 7, 2) : "")).join("")} />
      <path d={draw(false)} />
      {wrong && <path data-is="bad" d={draw(true)} />}
      {stopped < count && <><path data-is="bad" d={stack(stopped * 10, 19, 5, 7)} /><path data-is="gone" d={`M${stopped * 10 + 10} 17.5H${count * 10}`} /></>}
    </svg>
  );
}

/** The height of what happened said on one line, with its air. */
const ONE_MOMENT = 50;
/** What happened, the newest first, one square each on one line of time. `waiting`: how many are to come. The next wait of this page keeps the heights of its lines; `label`: by this name, whatever their number. */
export function Feed({ children, waiting = 0, label }: { label?: string } & ({ children: ReactNode; waiting?: undefined } | { waiting: number; children?: undefined })) {
  const list = useRef<HTMLOListElement>(null);
  const known = (lines: number) => (label ? `feed ${label}` : `feed ${typeof location === "undefined" ? "" : location.pathname.split("/", 3).join("/")} ${lines}`);
  useEffect(() => {
    const lines = [...list.current!.children] as HTMLElement[];
    if (waiting || !lines.length) return;
    const tall = lines.slice(0, 12).map((one) => one.offsetHeight);
    if (lastTime(known(lines.length)) || tall.some((height) => height > ONE_MOMENT)) keepTime(known(lines.length), tall);
  });
  const last = waiting ? lastTime<number[]>(known(waiting)) : undefined;
  return <ol ref={list} data-piece="feed" className={css.feed}>{Array.from({ length: waiting }, (_, i) => <li key={i} aria-hidden="true" style={last && { height: last[i] }}><p><Hole w={`${72 - ((i * 13) % 27)}%`} /></p><time><Hole w={40} /></time></li>)}{children}</ol>;
}

/** `tone`: bad is what is wrong now, warn what nobody was told, act what someone did about it. `detail`: after it, quiet: who, or by how much. */
export function FeedItem({ at, tone, detail, children }: { /** "14:02", "24 Dec 14:02", "Now" */ at: string; tone?: "bad" | "warn" | "act"; detail?: string; children: ReactNode }) {
  // The day is quiet beside its hour.
  const [, day, hour] = /^(.*?),? ?(\d\d:\d\d|Now)?$/.exec(at)!;
  return <li data-tone={tone}><p>{nameIn(children)}{detail && <small>{nameIn(detail)}</small>}</p><time>{day}{day && hour && " "}{hour && <b>{hour}</b>}</time></li>;
}

/** How high it was put, in steps that go up: 2 of 3. `quiet`: the steps alone, for the head of a column. */
export function Rank({ value, of = 3, quiet }: { value: number; of?: number; quiet?: boolean }) {
  const draw = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => block((from + i) * 4, (of - 1 - from - i) * 3, 3, (from + i + 1) * 3)).join("");
  return <svg className={css.rank} data-quiet={quiet || undefined} width={of * 5.6 - 1.4} height={of * 4.2} viewBox={`0 0 ${of * 4 - 1} ${of * 3}`} aria-hidden="true"><path d={draw(value, of)} /><path data-on="" d={draw(0, value)} /></svg>;
}

const DAY = 24 * 60;
/** One day of a schedule: when it ran, when it will, and what it missed. In a column whose head is <DayHours />. Moments are minutes since midnight. */
export function DayStrip({ runs, now, missed = [] }: { runs: readonly number[]; /** Left out for another day than today. */ now?: number; missed?: readonly number[] }) {
  // More than one run every ten minutes is a band, not marks.
  const dense = runs.length > 144;
  const marks = (minutes: readonly number[]) => minutes.map((minute) => `M${minute} 6V18`).join("");
  const [ran, ahead] = [runs.filter((minute) => now === undefined || minute <= now), runs.filter((minute) => now !== undefined && minute > now)];
  // From the one that did not come until one did.
  const until = (minute: number) => runs.find((one) => one > minute && (now === undefined || one <= now)) ?? now ?? DAY;
  const [tall, setTall] = useState(height);
  return (
    <svg className={css.day} viewBox={`0 0 ${DAY} 24`} preserveAspectRatio="none" role="img" aria-label={`${runs.length} runs in the day${missed.length ? `, ${missed.length} missed` : ""}`}>
      <path data-is="foot" d={`M0 17H${DAY}`} />
      {dense ? <path data-is="band" d={`M${runs[0]!} 12H${now ?? DAY}`} /> : <><path d={marks(ran)} /><path data-ahead="" d={marks(ahead)} /></>}
      {missed.length > 0 && <><path data-is="late" d={missed.map((minute) => `M${minute} 12H${until(minute)}`).join("")} /><path data-is="missed" d={missed.map((minute) => `M${minute} 4V20`).join("")} /></>}
      {now !== undefined && <path data-is="now" d={`M${now} 0V24`} />}
    </svg>
  );
}
/** The hours over a column of <DayStrip />. */
export function DayHours() {
  return <span className={css.scale}>{["00", "06", "12", "18", "24"].map((hour) => <i key={hour}>{hour}</i>)}</span>;
}

/** The last runs of one thing, one bar each, as long as it took. A run that never came is an empty frame. */
export function RunBars({ waiting, runs = [], format, from, to, height = 92 }: { waiting?: undefined; runs: readonly { id: string; took: number | null; bad?: boolean }[]; format: (value: number) => string; /** Under the first and the last. */ from: string; to: string; height?: number } | { waiting: true; runs?: undefined; format?: undefined; from?: undefined; to?: undefined; height?: number }) {
  const top = Math.max(1, ...runs.map((run) => run.took ?? 0)) * 1.1;
  const id = useId();
  const share = Math.min(8, 80 / Math.max(1, runs.length));
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting });
  // It is as high as its place: in a block that takes what is left, the runs do too.
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setTall(Math.floor(entry!.contentRect.height)));
    watch.observe(place.current!.firstElementChild!);
    return () => watch.disconnect();
  }, [waiting]);
  if (format === undefined) return <div ref={place} data-piece="runs" className={css.runs} aria-hidden="true"><div className={css.bars} style={{ minHeight: height }}><Wire /></div><p key="waiting"><span><Hole w={40} /></span><span><Hole w={40} /></span></p></div>;
  return (
    <div ref={place} data-piece="runs" className={css.runs}>
      <div className={css.bars} style={{ minHeight: height }}><svg data-comes="up" role="img" aria-label={`${runs.length} runs, the longest took ${format(top / 1.1)}`}>
        {[false, true].map((bad) => <g key={String(bad)} style={tinted(bad)}><Ground id={`${id}${bad}`} base={tall} /></g>)}
        {runs.map((run, i) => {
          const high = run.took === null ? tall - 1 : Math.max(2, Math.round((run.took / top) * tall));
          const x = `${i * Math.min(10, (100 - share) / Math.max(1, runs.length - 1))}%`;
          const wide = `${share}%`;
          return (
            <g key={run.id} style={tinted(run.bad)}>
              <title>{run.took === null ? "Did not run" : format(run.took)}</title>
              {run.took === null ? <rect data-missed="" x={x} y={1} width={wide} height={high} /> : <><rect x={x} y={tall - high} width={wide} height={high} fill={`url(#${id}${run.bad ?? false})`} /><rect data-top="" x={x} y={tall - high} width={wide} height={2} /></>}
            </g>
          );
        })}
      </svg></div>
      <p><span>{from}</span><span data-bad={runs.at(-1)?.took === null || undefined}>{to}</span></p>
    </div>
  );
}

/** The height of a fact on one line, with the line under it. */
const ONE_LINE = 37;
type Fact = readonly [name: string, value: ReactNode, /** Its page: the value opens it. */ to?: Subject];
/** What stands beside these is what was answered: `400` alone is a status there. */
const ANSWERS = /^(?:answer|answered|status|it says)$/i;
/**
 * Facts in ruled rows: the name at the left, the value at the right edge. One that has no room there goes under its name, whole. `waiting`: the names of the facts to come.
 * `onPress`: a fact is pressed, to keep only what has it: one stop for Tab, then the arrows or j and k. A value that has a page still opens it.
 */
export function Pairs({ rows, waiting, onPress, of = "" }: ({ rows: readonly (Fact | null | false | undefined)[]; waiting?: undefined } | { waiting: readonly string[]; rows?: undefined }) & { onPress?: (name: string) => void; /** Which one it is, where a page has several of the same facts. */ of?: string }) {
  const list = useRef<HTMLUListElement & HTMLDListElement>(null);
  const keys = useOneStop(list);
  // The same facts on another page, or in its rail, are as high as what they say there.
  const known = `pairs ${of} ${typeof location === "undefined" ? "" : location.pathname.split("/", 3).join("/")} ${(waiting ?? rows!.map((row) => row && row[0]).filter(Boolean)).join()}`;
  // A value on several lines: the next wait keeps its height. The others are as high as a line, and nothing is written down for them.
  useEffect(() => {
    if (waiting) return;
    const keep = () => {
      const tall = [...(list.current?.children ?? [])].map((one) => (one as HTMLElement).offsetHeight);
      if (tall.some((height) => height > ONE_LINE) || lastTime(known)) keepTime(known, tall);
    };
    keep();
    // Its letters may still be those of the system, which are not as high.
    if (document.fonts.status === "loading") void document.fonts.ready.then(keep);
  });
  const last = waiting && lastTime<number[]>(known);
  const heightOf = (i: number) => (last ? { height: last[i] } : undefined);
  const facts = waiting?.map((name, i): Fact => [name, <span key={name} data-wait=""><Hole w={112 - ((i * 37) % 64)} /></span>]) ?? rows!.filter((row) => row !== null && row !== false && row !== undefined);
  const read = (value: ReactNode, name = "") => (typeof value === "string" ? <Read wraps as={ANSWERS.test(name) && statusInk(value) ? "status" : undefined}>{value}</Read> : value);
  const valueOf = ([name, value, to]: Fact) => (to ? <Go {...toOf(to)} className={css.open}>{read(value, name)}</Go> : read(value, name));
  if (!onPress) return <dl ref={list} data-piece="pairs" className={css.pairs} aria-busy={waiting ? true : undefined}>{facts.map((fact, i) => <div key={fact[0]} style={heightOf(i)}><dt>{read(fact[0])}</dt><dd>{valueOf(fact)}</dd></div>)}</dl>;
  return (
    <ul ref={list} data-piece="pairs" className={css.pairs} aria-busy={waiting ? true : undefined} {...keys}>
      {facts.map((fact, i) => {
        const [name, , to] = fact;
        return <li key={name} style={heightOf(i)}><button type="button" data-press={waiting ? undefined : ""} disabled={waiting !== undefined} onClick={() => onPress(name)}><span>{read(name)}</span>{!to && <b>{valueOf(fact)}</b>}</button>{to && <b>{valueOf(fact)}</b>}</li>;
      })}
    </ul>
  );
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

type AmongProps = { waiting?: undefined; value: number; /** What the mark is, when it is not this one: "Avg", and then its figure stands with it. */ name?: string; /** Left out: all of them are lit up to where nearly all end. */ p50?: number; p95: number; most: number; format: (value: number) => string; /** The same in words, for who cannot see it. */ label: string };
/** This one among the others: lit up to where half of them end, dim up to where nearly all do, and a mark where this one ends. */
export function Among(props: AmongProps | { waiting: true; name?: string }) {
  const { name } = props;
  if (props.waiting) return <div className={css.among}><span /><Hole w="100%" as="bar" /><p>{(name ? ["p95", "Max"] : ["p50", "p95", "Max"]).map((name) => <span key={name}>{name} <Hole w={32} /></span>)}</p></div>;
  const { value, p50, p95, most, format, label } = props;
  const whole = Math.max(value, most) || 1;
  const at = `${(value / whole) * 100}%`;
  return (
    <div className={css.among} role="img" aria-label={label}>
      <span style={{ left: at, translate: `-${at}` }}>{name ? <>{name} <b>{withUnit(format(value))}</b></> : "this one"}</span>
      <i className={blocks.blocks} style={blocksOf([...(p50 === undefined ? [] : [{ to: p50 / whole, hue: "var(--k-blue)" }]), { to: p95 / whole, hue: p50 === undefined ? "var(--k-blue)" : "var(--k-blue-dim)" }])}><u style={{ left: at }} /></i>
      <p>{([["p50", p50], ["p95", p95], ["Max", most]] as const).map(([name, took]) => took !== undefined && <span key={name}>{name} <b>{withUnit(format(took))}</b></span>)}</p>
    </div>
  );
}

/** The four kinds of limit, each as it is read on a chart. `isOn`: the one that is chosen. */
export function LimitMark({ kind, isOn }: { kind: "value" | "kept" | "each" | "usual"; isOn?: boolean }) {
  return (
    <svg className={css.limit} viewBox="0 0 56 26" data-on={isOn || undefined} aria-hidden="true">
      {kind === "value" && <><path d="M0 18.5H14V16.5H27.5V5.5H41.5V16.5H56" /><path data-limit="" d="M0 11H56" /></>}
      {kind === "kept" && <><rect x="0" y="8" width="56" height="13" /><rect data-gap="" x="12" y="8" width="3" height="13" /><rect data-gap="" x="33" y="8" width="5" height="13" /><path data-limit="" d="M0 4.5H56" /></>}
      {kind === "each" && <><rect x="0" y="4" width="34" height="4" /><rect x="0" y="11" width="46" height="4" /><rect x="0" y="18" width="20" height="4" /><path data-limit="" d="M40 1V25" /></>}
      {kind === "usual" && <><rect x="0" y="13" width="56" height="9" /><path d="M0 18.5H20V16.5H33.5V4.5H46.5V16.5H56" /></>}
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

/** What the icon beside a name says of it. A person, an agent or a page has a name that people wrote. */
/** A job and a schedule are named in code, so a machine reads them. A service and a provider have a name that people say. */
const MONO = new Set<Kind>(["queue", "clock"]);
/** An icon and a name in a row, 10 px apart. A name in one word is cut before its end, a sentence at its end. */
export function Named({ kind, bad, children }: { kind: Kind; bad?: boolean; children: ReactNode }) {
  return <span className={css.named}><PixelIcon kind={kind} size={12.6} bad={bad} />{typeof children !== "string" ? <span>{children}</span> : <span data-line="" title={children}>{MONO.has(kind) && !children.includes(" ") ? <Ident>{children}</Ident> : <Line as={asOf(kind)}>{children}</Line>}</span>}</span>;
}
