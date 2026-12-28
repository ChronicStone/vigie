import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Go } from "../lib/go.tsx";
import type { Reading } from "../lib/say.ts";
import { type Address, type Subject, toOf } from "../lib/subject.ts";
import { Hole, keepTime, lastTime, Light, useArrival } from "./arrive.tsx";
import { Line, nameIn } from "./ident.tsx";
import { Hidden } from "./kit.tsx";
import { asStep, type NameOf } from "./names.ts";
import { PixelIcon, type Kind } from "./pixel.tsx";
import { useOneStop } from "./stop.ts";
import css from "./timeline.module.css";
import { withUnit } from "./unit.tsx";

export interface TimelineStep {
  id: string;
  name: ReactNode;
  /** From the start of the whole, in milliseconds. */
  start: number;
  took: number;
  /** Inside how many others. */
  depth?: number;
  /** What it was made of: the colour of its bar. */
  as?: "code" | "database" | "provider" | "queue" | "cache";
  bad?: boolean;
  /** How its name is read. Its icon too when it is no step of a trace, without `as`: the colour of a bar says what a step was made of. */
  kind?: Kind;
  /** After the name, quiet: who did it. */
  by?: string;
  /** It was done many times: a bar for each, [start, took]. `start` and `took` are then of all of them. */
  marks?: readonly (readonly [start: number, took: number])[];
  /** It has not happened yet: a frame where it will be. */
  planned?: boolean;
  /** How long it may take, in ink across its lane, and its word. */
  limit?: { at: number; label?: string };
  /** How long it takes on other days: a mark on its bar. */
  usual?: number;
  /** At the right edge, before the figure: "429", "44 ×". */
  note?: string;
  figure?: string | Reading;
  /** Another drawing on the same hours, in place of its bar: the signs of life of a worker. */
  lane?: ReactNode;
  /** In brief: the whole is grey, and the one that took longest is white. */
  stands?: "whole" | "longest";
  /** Its page. */
  to?: Subject | Address;
}
/** The hours over the lanes. `now`: where it stands between the two, with its line across every lane. */
export type TimelineHours = { from: string; to: string; now?: { at: number; label?: string } };
type Known = { label: string; /** Vertical lines, to read a bar by. */ parts?: number; /** A few steps of a trace, in thin ruled rows: the icon of each says what it was made of. */ brief?: boolean };
type TimelineProps = Known & ({ waiting?: false; steps: readonly TimelineStep[]; /** How long it all took. */ whole: number; format: (took: number) => string; hours?: TimelineHours; /** What is left out: "3 shorter steps". */ more?: string; /** A press on a lane reads it. Without it, and without a page of their own, they are only read. */ onPick?: (id: string) => void; picked?: string } | { waiting: true });

/** What a step was made of says how its name is read: a statement, a call to a company, a command of a cache. */
const SPOKEN: Partial<Record<NonNullable<TimelineStep["as"]>, NameOf>> = { database: "sql", provider: "address", cache: "cache" };
/** How a trace usually nests, for the first one that waits. */
const DEPTHS = [0, 1, 1, 2, 1];
const WIDTHS = [88, 74, 26, 110, 92];
/** More bars than that in one lane are one bar. */
const MOST = 200;

/** What the next wait keeps of this one: how many lanes, where they begin and end, and what is under them. */
type Shape = { lanes: number; name: number; note: number; figure: number; more: boolean; hours: boolean; press: boolean; icons: boolean };
const FIRST: Shape = { lanes: DEPTHS.length, name: 0, note: 0, figure: 0, more: false, hours: false, press: false, icons: false };

/** Lanes on one scale of time, with their depth: a trace seen whole, the stages of an event, the tries of a run. */
export function Timeline(props: TimelineProps) {
  const { label, parts = 3, brief } = props;
  const there = props.waiting ? undefined : props;
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: !there });
  const keys = useOneStop(place);
  const steps = there?.steps;
  // The names take what they need, so where the lanes begin is only known with them: the next wait starts there at once.
  useEffect(() => {
    if (!steps?.length) return;
    const wide = (part: string | undefined) => Math.round(place.current!.querySelector<HTMLElement>(`.${part}`)?.offsetWidth ?? 0);
    keepTime(`lanes ${label}`, { lanes: steps.length, name: wide(css.name), note: wide(css.note), figure: wide(css.figure), more: Boolean(there!.more), hours: Boolean(there!.hours), press: isPressed, icons: steps.some(({ kind, as }) => kind && (brief || !as)) } satisfies Shape);
  });
  const isPressed = there ? Boolean(there.onPick) || there.steps.some(({ to }) => to) : false;
  const last = there ? FIRST : (lastTime<Shape>(`lanes ${label}`) ?? FIRST);
  const [notes, figures] = steps ? [steps.some(({ note }) => note), steps.some(({ figure }) => figure !== undefined)] : [last.note > 0, last.figure > 0];
  const [hours, more, press] = there ? [there.hours, there.more, isPressed] : [last.hours, last.more, last.press];
  const ends = notes || figures;
  return (
    <div ref={place} data-piece="steps" className={css.timeline} data-ends={ends || undefined} data-nested={steps?.some(({ depth }) => depth) || undefined} data-presses={press || undefined} data-brief={brief || undefined} aria-busy={!there || undefined} {...keys}>
      <div className={css.steps} role="list" aria-label={label} style={{ "--parts": parts, ...(last.name > 0 && { "--names": `${last.name}px`, "--note": `${last.note}px`, "--figure": `${last.figure}px` }) } as CSSProperties}>
        {hours && <Hours of={hours === true ? undefined : hours} whole={there?.whole ?? 1} />}
        {there
          ? there.steps.map((step, nth) => <Lane key={step.id} step={step} nth={nth} notes={notes} figures={figures} {...there} isOn={there.picked === step.id} />)
          : Array.from({ length: Math.max(1, Math.min(40, last.lanes)) }, (_, i) => (
              <div key={i} className={css.step} style={{ "--depth": last === FIRST || !ends ? DEPTHS[i % DEPTHS.length] : 0 } as CSSProperties} aria-hidden="true">
                <span className={css.name} data-wait="">{last.icons && <Hole w={12} />}<Hole w={WIDTHS[i % WIDTHS.length]!} /></span>
                <span className={css.lane} />
                {notes && <span className={css.note} />}
                {figures && <span className={css.figure} data-wait=""><Hole w={40} /></span>}
              </div>
            ))}
        {more && <p className={css.more} data-wait={there ? undefined : ""}>{more === true ? <Hole w={96} /> : more}</p>}
        {!there && <span className={css.light}><Light rank={1} /></span>}
      </div>
    </div>
  );
}

const HUES = { whole: "var(--k-unlit)", longest: "var(--k-lit)" };
const share = (time: number, whole: number) => Math.min(1, Math.max(0, time / (whole || 1)));
const at = (part: number) => `${part * 100}%`;

function Lane({ step, nth, notes, figures, whole, format, hours, brief, onPick, isOn }: { step: TimelineStep; brief?: boolean; nth: number; notes: boolean; figures: boolean; whole: number; format: (took: number) => string; hours?: TimelineHours; onPick?: (id: string) => void; isOn: boolean }) {
  const { id, name, start, took, depth = 0, as: made, bad, kind, by, marks = [[start, took]], planned, limit, usual, note, figure, lane, stands, to } = step;
  const as = made ?? "code";
  const reached = Math.max(share(start + took, whole), limit ? share(start + limit.at, whole) : 0);
  const read = typeof figure === "string" ? { value: figure } : figure;
  const inside = (
    <>
      <span className={css.name} data-line="" data-comes="" style={{ "--turn": Math.min(nth, 10) } as CSSProperties} title={typeof name === "string" ? name : undefined}>
        {kind && (brief || !made) && <PixelIcon kind={kind} size={12.6} plain={brief} bad={bad} />}
        <b>{typeof name === "string" ? <Line as={SPOKEN[as] ?? asStep(kind)}>{name}</Line> : name}</b>
        {by && <small>{nameIn(by)}</small>}
        {!read && !lane && <Hidden>{format(took)}</Hidden>}
      </span>
      <span className={css.lane}>
        {hours?.now && <u style={{ left: at(share(hours.now.at, whole)) }} />}
        {lane ?? (marks.length > MOST ? [[start, took] as const] : marks).map(([from, long], i) => <i key={i} data-comes="along" data-planned={planned || undefined} title={format(long)} style={{ left: `min(${at(share(from, whole))}, 100% - 3px)`, width: marks.length > 1 ? `calc(${at(share(long, whole))} - 1px)` : at(share(long, whole)) }} />)}
        {usual !== undefined && <s data-usual="" title={`Usually ${format(usual)}`} style={{ left: at(share(start + usual, whole)) }} />}
        {limit && start + limit.at <= whole && <s title={limit.label ?? format(limit.at)} style={{ left: at(share(start + limit.at, whole)) }} />}
        {limit?.label && reached < 0.7 && <em style={{ left: at(reached) }}>{limit.label}</em>}
      </span>
      {notes && <span className={css.note}>{note}</span>}
      {figures && <span className={css.figure}>{read && withUnit(read.value, read.unit)}</span>}
    </>
  );
  const common = { className: css.step, "data-bad": bad || undefined, "data-many": marks.length > 1 || undefined, "data-on": isOn || undefined, "data-planned": planned || undefined, style: { "--depth": depth, "--hue": bad ? "var(--k-bad)" : !brief ? `var(--k-step-${as})` : stands ? HUES[stands] : "var(--k-blue)" } as CSSProperties };
  const address = to && ("is" in to ? toOf(to) : to);
  return (
    <div role="listitem" className={css.item}>
      {address ? <Go {...common} to={address.to} search={address.search} data-press="">{inside}</Go>
        : onPick && !planned ? <button {...common} type="button" data-press="" aria-pressed={isOn} onClick={() => onPick(id)}>{inside}</button>
        : <div {...common}>{inside}</div>}
    </div>
  );
}

/** Now is said where it is, unless it would touch the first or the last hour. */
function Hours({ of, whole }: { of?: TimelineHours; whole: number }) {
  const now = of?.now && share(of.now.at, whole);
  return (
    <div className={css.hours} aria-hidden="true" data-wait={of ? undefined : ""}>
      <span>{of ? <><em>{of.from}</em>{now !== undefined && now > 0.2 && now < 0.8 && <em style={{ left: at(now) }} data-now="">{of.now!.label ?? "Now"}</em>}<em>{of.to}</em></> : <><Hole w={34} /><Hole w={34} /></>}</span>
    </div>
  );
}
