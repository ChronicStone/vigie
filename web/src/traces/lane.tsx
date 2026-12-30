import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import type { Step } from "@server/answers/trace-steps.ts";
import { count, length, often } from "@web/lib/say.ts";
import { iconOf, shadeOf, tookOf } from "@web/lib/steps.ts";
import { Light } from "../kit/arrive.tsx";
import { Hidden, asStep, Ends, Hole, Read } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { saidOn, scaleOf, writtenOn } from "./reading.ts";
import css from "./trace.module.css";

const hueOf = (step: Pick<Step, "kind">) => `var(--k-step-${shadeOf(step.kind)})`;
/** A step stands 13 px inside what holds it, as the rails of trace.module.css. Beyond nine levels it keeps its place, and the names their room. */
const deepOf = (depth: number) => Math.min(depth, 9);
/** Of a level, of one letter of a name, and of all that stands beside it. */
const [INSIDE, LETTER, BESIDE] = [13, 7.2, 36];
/** What the longest name needs, so that the bars take the rest. */
const needOf = (steps: readonly Step[]) => Math.ceil(steps.reduce((most, step) => Math.max(most, deepOf(step.depth) * INSIDE + step.name.length * LETTER + (step.calls.length ? 72 : 0)), 0) + BESIDE);

/** What stays over the rows while they scroll, and the room over the first one. */
const HEAD = 44;
/** How tall a step is, and the room over the first. On a phone its bar runs below its name. */
const sizesOf = (narrow: boolean) => (narrow ? { height: 48, over: 4 } : { height: 30, over: 14 });
/** From this many the whole trace stands over its lanes: with fewer the lanes are the whole trace. */
const MANY = 40;

export type Zoom = readonly [from: number, to: number];
export interface LaneHandle { focus: () => void }

/**
 * Every step on the time of the trace, from two to thousands. Drag to look closer, press twice to see it all again.
 * One stop for the Tab key: up and down move, left and right fold and unfold.
 * `head`: over the names, on the line of the scale. What is under it, the logs of a short trace, scrolls with the rows and ends the block.
 */
export function Lane({ ref, steps, all = steps, whole, parents, logs, zoom, onZoom, selected, onSelect, shut, onFold, head, empty, children }: {
  ref?: Ref<LaneHandle>; steps: readonly Step[]; /** With those a search or a fold hides: what the strip of the whole trace draws. */ all?: readonly Step[]; /** How long it lasted, in ms. */ whole: number; /** Ids of steps that hold others. */ parents: ReadonlyMap<string, number>; /** When a warning or an error was logged, by step. */ logs: ReadonlyMap<string, readonly number[]>;
  zoom: Zoom | null; onZoom: (zoom: Zoom | null) => void; selected: string | null; onSelect: (id: string | null) => void; shut: ReadonlySet<string>; onFold: (id: string, shut: boolean) => void;
  head: ReactNode; empty: string; children?: ReactNode;
}) {
  // Of a row, as in trace.module.css: a name and its bar share it, or stand one above the other.
  const narrow = useNarrow();
  const { height, over } = sizesOf(narrow);
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const axis = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const picked = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  const dragged = useRef(false);
  const [room, setRoom] = useState(640);
  const { from: a, to: z, step: every, ticks } = useMemo(() => scaleOf(whole, zoom, room), [whole, zoom, room]);
  const end = useMemo(() => scaleOf(whole, null, room).to, [whole, room]);
  useImperativeHandle(ref, () => ({ focus: () => tree.current?.focus({ preventScroll: true }) }));
  useEffect(() => {
    const seen = new ResizeObserver(() => axis.current && setRoom(axis.current.clientWidth));
    if (axis.current) seen.observe(axis.current);
    return () => seen.disconnect();
  }, []);

  // On a phone the page scrolls, and the rows are only a part of it.
  const [above, setAbove] = useState(0);
  const scrolled = () => (narrow ? (scroller.current?.closest<HTMLElement>("[data-scrolls]") ?? null) : scroller.current);
  useLayoutEffect(() => { const page = narrow && scrolled(); setAbove(page ? Math.round(tree.current!.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop) : 0); }, [narrow, steps.length]);
  const virtual = useVirtualizer({ count: steps.length, getScrollElement: scrolled, estimateSize: () => height, overscan: 14, getItemKey: (i) => steps[i]!.id, paddingStart: over, paddingEnd: over, scrollMargin: above, scrollPaddingStart: narrow ? 0 : HEAD });
  useEffect(() => virtual.measure(), [virtual, height]);
  const at = steps.findIndex((step) => step.id === selected);
  // Brings the step a link names into view, once.
  const [first] = useState(at);
  useEffect(() => { if (first > 6) virtual.scrollToIndex(first, { align: "center" }); }, [first, virtual]);

  const lane = () => axis.current!.getBoundingClientRect();
  const timeAt = (x: number) => { const box = lane(); return a + Math.min(1, Math.max(0, (x - box.left) / box.width)) * (z - a); };
  const within = (event: PointerEvent) => { const box = lane(); return event.pointerType === "mouse" && event.clientX >= box.left && event.clientX <= box.right; };
  const place = (element: HTMLElement | null, left: number, right?: number) => {
    if (!element) return;
    const [box, frame] = [lane(), scroller.current!.getBoundingClientRect()];
    const x = (time: number) => box.left - frame.left + ((time - a) / (z - a)) * box.width;
    element.hidden = false;
    element.style.left = `${x(left)}px`;
    if (right !== undefined) element.style.width = `${x(right) - x(left)}px`;
  };
  const move = (event: PointerEvent) => {
    const line = cursor.current!;
    if (!within(event)) { line.hidden = true; if (from.current === null) return; }
    const now = timeAt(event.clientX);
    if (within(event)) { place(line, now); line.firstElementChild!.textContent = length(now); }
    if (from.current === null) return;
    dragged.current ||= Math.abs(now - from.current) > (z - a) * 0.01;
    if (dragged.current) place(picked.current, Math.min(now, from.current), Math.max(now, from.current));
  };
  const drop = (event: PointerEvent) => {
    if (from.current !== null && dragged.current) { const now = timeAt(event.clientX); onZoom([Math.min(now, from.current), Math.max(now, from.current)]); }
    from.current = null;
    picked.current!.hidden = true;
  };
  const press = (step: Step, name: boolean) => {
    if (dragged.current) { dragged.current = false; return; }
    if (name && step.id === selected && parents.has(step.id)) onFold(step.id, !shut.has(step.id));
    else onSelect(step.id);
  };
  const go = (to: number) => {
    const next = steps[Math.max(0, Math.min(steps.length - 1, to))];
    if (!next) return;
    onSelect(next.id);
    virtual.scrollToIndex(steps.indexOf(next));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const here = steps[at];
    const page = Math.max(1, Math.floor((scrolled()!.clientHeight - HEAD) / height) - 2);
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(at + 1), ArrowUp: () => go(at - 1), j: () => go(at + 1), k: () => go(at - 1), PageDown: () => go(at + page), PageUp: () => go(at - page), Home: () => go(0), End: () => go(steps.length - 1),
      ArrowLeft: () => { if (!here) return; if (parents.has(here.id) && !shut.has(here.id)) onFold(here.id, true); else if (here.parent) go(steps.findIndex(({ id }) => id === here.parent)); },
      ArrowRight: () => { if (here && shut.has(here.id)) onFold(here.id, false); else if (here && parents.has(here.id)) go(at + 1); },
    };
    const key = keys[event.key];
    if (!key) return;
    event.preventDefault();
    key();
  };
  const need = useMemo(() => needOf(steps), [steps]);
  const [top, tall] = [(virtual.getVirtualItems()[0]?.start ?? above) - above, virtual.getTotalSize()];
  // A search leaves out what holds a step: no line would lead to it.
  const apart = useMemo(() => steps.some(({ depth }, i) => depth > (steps[i - 1]?.depth ?? -1) + 1), [steps]);
  const across = (time: number) => ((time - a) / (z - a)) * 100;
  const said = writtenOn(saidOn(ticks, every), ticks.map((tick) => (across(tick) / 100) * room), room);
  return (
    <div ref={scroller} className={css.lane} onPointerMove={move} onPointerLeave={() => { if (from.current === null) cursor.current!.hidden = true; }} style={{ "--need": `${need}px`, "--every": `${(every / (z - a)) * 100}%`, "--first": `${across(ticks[0] ?? a)}%` } as CSSProperties}>
      <div className={css.heads}>
        <div className={css.head}>{head}</div>
        <div ref={axis} className={css.axis}>
          {ticks.map((tick, i) => <i key={tick} style={{ left: `${across(tick)}%` }} data-end={across(tick) > 99 || undefined}>{said[i]}</i>)}
          {(narrow || zoom || all.length > MANY) && <Overview steps={all} whole={end} zoom={zoom} onZoom={onZoom} />}
        </div>
        <span>Duration</span>
      </div>
      <div ref={tree} className={css.rows} data-apart={apart || undefined} role="tree" aria-label="Steps" tabIndex={0} aria-activedescendant={at < 0 ? undefined : `step-${steps[at]!.id}`} onKeyDown={onKeyDown} style={{ flexBasis: tall }} onPointerDown={(event) => { dragged.current = false; if (within(event) && event.button === 0) { from.current = timeAt(event.clientX); event.currentTarget.setPointerCapture(event.pointerId); } }} onPointerUp={drop} onDoubleClick={() => onZoom(null)}
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); const step = steps[Math.floor((event.clientY - box.top - over) / height)]; if (step) press(step, event.clientX < lane().left); }}>
        <div style={{ translate: `0 ${top}px` }}>
          {virtual.getVirtualItems().map(({ index, key }) => { const step = steps[index]!; return <Row key={key} step={step} a={a} z={z} room={room} on={index === at} inside={parents.get(step.id) ?? 0} shut={shut.has(step.id)} logs={logs.get(step.id)} />; })}
        </div>
        <div ref={cursor} className={css.cursor} hidden><b /></div>
        <div ref={picked} className={css.picked} hidden />
        {steps.length === 0 && <p className={css.none}>{empty}</p>}
      </div>
      {children}
    </div>
  );
}

/** A run of calls is drawn call by call while they can be told apart. */
const DRAWN = 160;

/** Where the word is whole beside its bar, on the right first. When there is no room what it answered goes alone: "402". The rail says the rest. */
function besideOf(step: Step, word: string, left: number, right: number, room: number) {
  if (step.missing || step.run) return { word, style: { right: 0 } };
  for (const one of new Set([word, /^\d{3}\b/.exec(word)?.[0] ?? "Failed"])) {
    const wide = one.length * 7.4 + 12;
    if (((100 - Math.max(0, right)) / 100) * room > wide) return { word: one, style: { left: `calc(${Math.max(0, right)}% + 8px)` } };
    if ((Math.min(100, left) / 100) * room > wide) return { word: one, style: { right: `calc(${100 - Math.min(100, left)}% + 8px)` } };
  }
  return null;
}

const Row = memo(function Row({ step, a, z, room, on, inside, shut, logs }: { step: Step; a: number; z: number; room: number; on: boolean; inside: number; shut: boolean; logs: readonly number[] | undefined }) {
  const x = (time: number) => ((time - a) / (z - a)) * 100;
  const [left, right] = [x(step.start), x(step.start + step.duration)];
  const out = right < 0 || left > 100;
  const word = step.missing ? "Never reached" : step.run ? { waiting: "Not taken yet", failed: "Failed", refused: "Refused", done: "Done" }[step.run.state] : step.why;
  const beside = word && (!out || step.missing || step.run) ? besideOf(step, word, left, right, room) : null;
  const calls = step.calls.length > DRAWN ? step.calls.filter((_, i) => i % Math.ceil(step.calls.length / DRAWN) === 0) : step.calls;
  // A job that waits goes on past the edge; one that ran elsewhere, and ends beyond this trace, has no bar here.
  const waits = step.run?.state === "waiting";
  const bars: { from: number; long: number; open?: boolean }[] = step.missing || out || (step.run && !waits && right > 100) ? []
    : calls.length ? calls.map(([start, took]) => ({ from: x(start), long: (took / (z - a)) * 100 }))
    : [{ from: Math.max(0, left), long: Math.min(100, right) - Math.max(0, left), open: waits }];
  return (
    <div id={`step-${step.id}`} className={css.row} role="treeitem" aria-level={step.depth + 1} aria-selected={on} aria-expanded={inside ? !shut : undefined} data-bad={step.bad || step.run?.state === "failed" ? (step.carried ? "carried" : "") : undefined} data-missing={step.missing || (step.run && step.run.state !== "failed") || undefined} data-refused={step.run?.state === "refused" || undefined} style={{ "--hue": hueOf(step), "--depth": deepOf(step.depth) } as CSSProperties}>
      <span className={css.name}>
        <span title={step.name} data-line=""><Ends as={asStep(iconOf(step))}>{step.name}</Ends></span>
        {step.calls.length > 0 && <> <small data-many="">{often(step.calls.length)}</small></>}
        {shut && <> <small>{`${count(inside)} inside`}</small></>}
      </span>{" "}
      <span className={css.track}>
        {bars.map(({ from, long, open }) => <i key={from} data-open={open || undefined} style={{ left: `${from}%`, width: open ? `${100 - from}%` : calls.length ? `max(1px, ${long}% - 1px)` : `${long}%` }} />)}
        {logs?.map((time, i) => { const spot = x(time); return spot >= 0 && spot <= 100 ? <u key={i} style={{ left: `${spot}%` }} /> : null; })}
        {beside ? <em style={beside.style}><Read as={/^[1-5]\d\d$/.test(beside.word) ? "status" : undefined}>{beside.word}</Read></em> : word && <Hidden>{word}</Hidden>}
      </span>{" "}
      <span className={css.took}>{step.missing || step.run?.state === "waiting" ? "" : <Read>{length(tookOf(step))}</Read>}</span>
    </div>
  );
});

/** What the next wait keeps of the rows: how deep, how long a name. */
export type RowToCome = { depth: number; name: number };
export const rowsToCome = (steps: readonly Step[]): RowToCome[] => steps.slice(0, 40).map((step) => ({ depth: Math.min(step.depth, 9), name: Math.min(48, step.name.length) }));
/** The rows of the last trace, before those of this one: names to come, and lanes that are empty. */
export function LaneToCome({ rows, head, children }: { rows: readonly RowToCome[]; head: ReactNode; children?: ReactNode }) {
  const { over } = sizesOf(useNarrow());
  const need = Math.ceil(rows.reduce((most, { depth, name }) => Math.max(most, depth * INSIDE + name * LETTER), 0) + BESIDE);
  return (
    <div className={css.lane} aria-busy="true" style={{ "--need": `${need}px`, "--first": "0%", "--every": "33.33%" } as CSSProperties}>
      <div className={css.heads}><div className={css.head}>{head}</div><div className={css.axis}>{[0, 1, 2, 3].map((i) => <i key={i} style={{ left: `${(i / 3) * 100}%` }} data-end={i === 3 || undefined}><Hole w={i ? 24 : 8} /></i>)}</div><span>Duration</span></div>
      <div className={css.rows} aria-hidden="true">
        <div style={{ translate: `0 ${over}px` }}>
          {rows.map(({ depth, name }, i) => (
            <div key={i} className={css.row} data-wait="" style={{ "--depth": depth } as CSSProperties}>
              <span className={css.name}><Hole w={Math.round(name * 5.4)} /></span>
              <span className={css.track} />
              <span className={css.took}><Hole w={40} /></span>
            </div>
          ))}
        </div>
        <span className={css.light}><Light rank={1} /></span>
      </div>
      {children}
    </div>
  );
}

/** The whole trace in one strip, as long as its scale. Drag over it to look closer, press to move there, press twice to see it all. */
function Overview({ steps, whole, zoom, onZoom }: { steps: readonly Step[]; whole: number; zoom: Zoom | null; onZoom: (zoom: Zoom | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  const shape = useMemo(() => {
    const leaves = steps.filter((step) => step.own > 0 && !step.missing && !step.run);
    const every = Math.ceil(leaves.length / 600);
    const drawn = leaves.filter((step, i) => step.bad || i % every === 0);
    const lines = new Map<string, string>();
    // One under the other, in the order they ran: the shape of the rows below.
    drawn.forEach((step, i) => {
      const from = (step.start / whole) * 1000;
      const hue = step.bad ? `var(--k-bad${step.carried ? "-dim" : ""})` : hueOf(step);
      // Among thousands it is as thin as a hair: a line across the strip shows where it broke.
      if (step.bad && !step.carried && leaves.length > MANY) lines.set(hue, `${lines.get(hue) ?? ""}M${Math.round(from)} 0V100`);
      lines.set(hue, `${lines.get(hue) ?? ""}M${Math.round(from)} ${Math.round(12 + (i / Math.max(1, drawn.length - 1)) * 76)}h${Math.max(3, Math.round((step.duration / whole) * 1000))}`);
    });
    return [...lines].map(([hue, line]) => <path key={hue} d={line} stroke={hue} />);
  }, [steps, whole]);
  const time = (event: PointerEvent) => { const { left, width } = box.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (event.clientX - left) / width)) * whole; };
  const [a, z] = zoom ?? [0, whole];
  const closer = zoom !== null;
  const drop = (event: PointerEvent) => {
    if (from.current === null) return;
    const [start, end] = [from.current, time(event)];
    from.current = null;
    if (Math.abs(end - start) > whole * 0.01) onZoom([Math.min(start, end), Math.max(start, end)]);
    else if (closer) { const half = (z - a) / 2; const middle = Math.min(whole - half, Math.max(half, end)); onZoom([middle - half, middle + half]); }
  };
  return (
    <div ref={box} className={css.overview} role="img" aria-label="The whole trace" onPointerDown={(event) => { from.current = time(event); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerUp={drop} onDoubleClick={() => onZoom(null)}>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">{shape}</svg>
      {closer && <b style={{ left: `${(a / whole) * 100}%`, width: `${((z - a) / whole) * 100}%` }} />}
    </div>
  );
}
