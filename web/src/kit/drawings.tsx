import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Go } from "../lib/go.tsx";
import { count } from "../lib/say.ts";
import { type Subject, toOf } from "../lib/subject.ts";
import { Hole, keepTime, lastTime, onPage, useArrival, Wire } from "./arrive.tsx";
import { narrowed } from "../lib/bars.ts";
import { Bars } from "./bars.tsx";
import { block, blocksOf, stack } from "./blocks.ts";
import blocks from "./blocks.module.css";
import { clock } from "./chart/format.ts";
import { Ground } from "./chart/ground.tsx";
import css from "./drawings.module.css";
import { Ends, nameIn } from "./ident.tsx";
import { Pips, Squares } from "./meter.tsx";
import beside from "./named.module.css";
import { PixelIcon, tinted, type Kind } from "./pixel.tsx";
import { withUnit } from "./unit.tsx";

const TO_COME = Array.from({ length: 8 }, () => "off" as const);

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
export function Beats({ rows = [], from, to, now, low, waiting }: { rows: readonly BeatRow[]; from: number; to: number; /** `to` is this moment. */ now?: boolean; /** Many rows, close to each other, with nothing but their name before them: they take the height there is and scroll over the hours. */ low?: boolean; waiting?: undefined } | { waiting: number; rows?: undefined; from: number; to: number; now?: boolean; low?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: waiting !== undefined });
  const known = onPage("beats");
  const named = waiting === undefined ? Math.min(280, Math.max(150, 24 + 8.4 * Math.max(0, ...rows.map(({ name }) => name.length)))) : (lastTime(known) ?? 150);
  useEffect(() => { if (waiting === undefined) keepTime(known, named); }, [waiting, known, named]);
  return (
    <div ref={place} data-piece="beats" className={css.beats} data-low={low || undefined} /* Many scroll: the keys reach them. */ tabIndex={low ? 0 : undefined} role={low ? "group" : undefined} aria-label={low ? "Signs of life" : undefined} style={{ "--named": `${named}px` } as CSSProperties}>
      {Array.from({ length: waiting ?? 0 }, (_, i) => <div key={i} className={css.beat}><span className={beside.named}><Hole w={96} /></span><span className={css.pulse}><Wire bottom={8} /></span><span className={css.note}><Hole w={64} /></span></div>)}
      {rows.map((row) => {
        return (
          <div key={row.name} className={css.beat}>
            <span className={beside.named}>{!low && <PixelIcon kind={row.kind ?? "worker"} bad={row.bad} />}<b data-line="" title={row.name}><Ends>{row.name}</Ends></b></span>
            {low && !row.bad ? <Bars low values={narrowed(row.beats, 60)} /> : <BeatLine beats={row.beats} bad={row.bad} />}
            <span className={css.note} data-bad={row.bad || undefined}>{row.note}</span>
          </div>
        );
      })}
      <div className={css.hours} aria-hidden="true">{(low ? [0, 1, 2, 3] : [0, 2]).map((quarter) => <span key={quarter}>{clock.format(from + (quarter * (to - from)) / 4)}</span>)}<span data-now={now || undefined}>{now ? "Now" : clock.format(to)}</span></div>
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

/** `tone`: bad is what is wrong now, warn what nobody was told, act what someone did about it. `detail`: after it, quiet: who, or by how much. `kind`: what sort of thing it was, in place of its square. `under`: more of it, on two lines at most. */
export function FeedItem({ at, tone, kind, detail, under, children }: { kind?: Kind; under?: string; /** "14:02", "24 Dec 14:02", "Now" */ at: string; tone?: "bad" | "warn" | "act"; detail?: string; children: ReactNode }) {
  // The day is quiet beside its hour.
  const [, day, hour] = /^(.*?),? ?(\d\d:\d\d|Now)?$/.exec(at)!;
  return <li data-tone={tone} data-kind={kind}>{kind && <PixelIcon kind={kind} size={12.6} plain />}<p>{nameIn(children)}{detail && <small>{nameIn(detail)}</small>}{under && <span data-under title={under}>{nameIn(under)}</span>}</p><time>{day}{day && hour && " "}{hour && <b>{hour}</b>}</time></li>;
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
  // So many that three pixels each would make a band of them too.
  const fine = runs.length > 48;
  const marks = (minutes: readonly number[]) => minutes.map((minute) => `M${minute} 6V18`).join("");
  const [ran, ahead] = [runs.filter((minute) => now === undefined || minute <= now), runs.filter((minute) => now !== undefined && minute > now)];
  // Of several that did not come one after the other, the first is the mark and the others are its line.
  const first = missed.filter((minute) => !missed.some((before) => before < minute && !runs.some((run) => run > before && run < minute)));
  // From the one that did not come until one did.
  const until = (minute: number) => runs.find((one) => one > minute && (now === undefined || one <= now)) ?? now ?? DAY;
  return (
    <svg className={css.day} viewBox={`0 0 ${DAY} 24`} preserveAspectRatio="none" role="img" aria-label={`${runs.length} runs in the day${missed.length ? `, ${missed.length} missed` : ""}`}>
      <path data-is="foot" d={`M0 17H${DAY}`} />
      {dense ? <path data-is="band" d={`M${runs[0]!} 12H${now ?? DAY}`} /> : <><path data-fine={fine || undefined} d={marks(ran)} />{!fine && <path data-ahead="" d={marks(ahead)} />}</>}
      {missed.length > 0 && <><path data-is="late" d={first.map((minute) => `M${minute} 12H${until(minute)}`).join("")} /><path data-is="missed" d={first.map((minute) => `M${minute} 4V20`).join("")} /></>}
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
  const [tall, setTall] = useState(height);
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
      <p>{([["p50", p50, 0], ["p95", p95, p50 ?? 0], ["Max", most]] as const).map(([name, took, before]) => took !== undefined && <Fragment key={name}>{before !== undefined && <i style={{ flexBasis: `calc(${((took - before) / whole) * 100}% - ${before ? 88 : 36}px)` }} />}<span>{name} <b>{withUnit(format(took))}</b></span></Fragment>)}</p>
    </div>
  );
}

const LIMIT = {
  value: [[0, 11, 16, 2], [3, 8, 10, 3], [5, 5, 6, 3], [7, 1, 2, 4]],
  kept: [[0, 1, 3, 12], [5, 4, 2, 9], [9, 6, 2, 7], [13, 1, 3, 12]],
  each: [[0, 11, 16, 2], [3, 8, 2, 2], [7, 8, 2, 2], [11, 8, 2, 2], [7, 5, 2, 2], [7, 2, 2, 2]],
  usual: [[0, 9, 16, 2], [4, 7, 2, 2], [8, 6, 2, 3], [11, 1, 2, 8]],
} as const;
/** The four kinds of limit, each as it is read on a chart, in squares. `isOn`: the one that is chosen. */
export function LimitMark({ kind, isOn }: { kind: keyof typeof LIMIT; isOn?: boolean }) {
  return (
    <svg className={css.limit} width={16} height={13} data-on={isOn || undefined} aria-hidden="true">
      <path d={LIMIT[kind].map(([x, y, wide, tall]) => block(x, y, wide, tall)).join("")} />
      {(kind === "value" || kind === "kept") && <path data-limit="" d={block(0, 3, 16, 1)} />}
    </svg>
  );
}

const PLOT = 88;
/** At which hours of the day something happened, over all days: a block for each time, and a ground behind the hours that are quiet, where they are dim. `at` and `quiet`: minutes since midnight, and what is quiet may pass midnight. */
export function ByHour({ title, at, quiet: [from, to], says }: { title: string; at: readonly number[]; quiet: readonly [from: number, to: number]; /** The same in words. */ says: string }) {
  const isQuiet = (minute: number) => (from <= to ? minute >= from && minute < to : minute >= from || minute < to);
  const hours = Array.from({ length: 24 }, (_, hour) => { const all = at.filter((minute) => Math.floor(minute / 60) === hour); return { all: all.length, dim: all.filter(isQuiet).length }; });
  const tall = PLOT / Math.max(3, ...hours.map(({ all }) => all));
  // Too many to be told apart are one bar.
  const gap = tall < 6 ? 0 : 2;
  const drawn = (dim: boolean) => hours.map((one, hour) => Array.from({ length: one.all }, (_, i) => (i < one.dim === dim ? block(hour * 10 + 1, PLOT - (i + 1) * tall, 8, tall - gap) : "")).join("")).join("");
  const grounds = (from <= to ? [[from, to]] : [[0, to], [from, 1440]]) as [number, number][];
  // The two ends of the quiet hours are said first, then midnight and noon where they have room.
  const named = [to, from, 0, 720].reduce<number[]>((all, each) => (all.some((one) => Math.abs(one - each) < 180) ? all : [...all, each]), []);
  return (
    <div className={css.byhour} role="img" aria-label={says}>
      <b aria-hidden="true">{title}</b>
      <svg viewBox={`0 0 240 ${PLOT}`} preserveAspectRatio="none" aria-hidden="true">
        <path data-ground="" d={grounds.map(([a, b]) => block(a / 6, 0, (b - a) / 6, PLOT)).join("")} />
        <path d={drawn(false)} />
        <path data-dim="" d={drawn(true)} />
      </svg>
      <p aria-hidden="true">{named.map((minute) => <span key={minute} style={{ left: `${minute / 14.4}%` }} data-last={minute > 1290 || undefined}>{minute % 60 ? `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}` : `${minute / 60} h`}</span>)}</p>
    </div>
  );
}
