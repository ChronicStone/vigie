import { createContext, Fragment, use, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Awaited, Tell, tellLong, useShort } from "./answer.ts";
import { Place } from "./place.ts";
import "./arrive.css";

/** The same as --k-arrive and --k-draw: a pixel that follows a curve is moved from here. */
export const ARRIVE = 320;
export const DRAW = "cubic-bezier(0.3, 0, 0.5, 1)";

/** What has another place now goes there from where it stood: `from` is that place, as a transform. Nothing on the page is placed twice, so nothing around it moves. */
export function glide(node: Element | null | undefined, from: string) {
  if (node && !matchMedia("(prefers-reduced-motion: reduce)").matches) node.animate([{ transform: from }, { transform: "none" }], { duration: 160, easing: "cubic-bezier(0.2, 0, 0, 1)" });
}

/** True for the short time in which the answer above has just come: what is drawn now for the first time arrives. */
export const Coming = createContext<RefObject<boolean>>({ current: false });

/** One observer for the whole page, and one that looks a screen ahead. */
const told = new WeakMap<Element, (seen: boolean) => void>();
const near = new WeakMap<Element, () => void>();
let ahead: IntersectionObserver | undefined;
/** Once, when it is in sight or about to be: the hundredth chart of a page is not drawn before somebody goes there. */
export function whenNear(node: Element, act: () => void) {
  if (node.getBoundingClientRect().top < innerHeight + AHEAD) { act(); return () => {}; }
  ahead ??= new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) if (isIntersecting) { near.get(target)?.(); ahead!.unobserve(target); near.delete(target); } }, { rootMargin: `${AHEAD}px` });
  near.set(node, act);
  ahead.observe(node);
  return () => { ahead!.unobserve(node); near.delete(node); };
}
const AHEAD = 600;

let eye: IntersectionObserver | undefined;
function watch(node: Element, tell: (seen: boolean) => void) {
  eye ??= new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) told.get(target)?.(isIntersecting); });
  told.set(node, tell);
  eye.observe(node);
  return () => { eye?.unobserve(node); told.delete(node); };
}

/** Where a curve goes, from 0 to 1 of its box: its lit pixel follows it. */
export type Course = readonly (readonly [x: number, y: number])[];

/**
 * The first time a piece has something to show after a wait, it carries data-arrives, and arrive.css plays the parts that are marked. Then no trace is left, so a refresh, a scroll or a sort plays nothing.
 * `ready`: it knows its size. `course`: for a curve, drawn in `on`.
 */
export function useArrival(piece: RefObject<HTMLElement | null>, { waiting = false, ready = true, course, on = piece }: { waiting?: boolean; ready?: boolean; course?: () => Course; on?: RefObject<HTMLElement | null> } = {}) {
  const coming = use(Coming);
  const waited = useRef(false);
  useLayoutEffect(() => {
    if (waiting) waited.current = true;
    const node = piece.current;
    if (waiting || !ready || !node || !(waited.current || coming.current)) return;
    waited.current = false;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.dataset.arrives = "";
    const head = course && on.current ? follow(on.current, course()) : undefined;
    const stop = () => { clearTimeout(timer); unwatch(); head?.remove(); delete node.dataset.arrives; };
    const timer = setTimeout(stop, ARRIVE + 40);
    // Out of sight it is simply there.
    const unwatch = watch(node, (seen) => { if (!seen) stop(); });
    return stop;
    // It plays when the wait ends, never because the curve is another one.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, ready, piece, coming]);
}

/** The lit pixel at the end of what is drawn so far. Moved by the same share of the same time as the curve, so the two stay together. */
function follow(node: HTMLElement, course: Course) {
  if (!course.length) return undefined;
  const head = document.createElement("i");
  head.dataset.head = "";
  node.append(head);
  const [start, end] = [course[0]!, course.at(-1)!];
  const at = (x: number, y: number, offset: number) => ({ offset: Math.min(1, Math.max(0, offset)), transform: `translate(${x * 100}%, ${y * 100}%)` });
  head.animate([at(start[0], start[1], 0), ...course.map(([x, y]) => at(x, y, x)), at(end[0], end[1], 1)], { duration: ARRIVE, easing: DRAW, fill: "forwards" });
  return head;
}

/** An empty place, as wide as what will fill it. */
export function Hole({ w, as }: { w: number | string; as?: "figure" | "bar" | /** A Tag. */ "tag" | /** A button. */ "control" }) {
  // A button that is only a drawing keeps its size where the others share a line.
  return <i data-hole={as ?? ""} data-square={as === "control" && (w === "var(--k-control)" || (typeof w === "number" && w <= 32)) ? "" : undefined} data-wait="" style={{ width: w }} aria-hidden="true" />;
}

/** How long each word is: what the wait of a sentence keeps of it. */
export const lettersOf = (text: string) => text.split(" ").filter(Boolean).map(({ length }) => length);
/** A sentence to come, which goes to the next line where it did. `wide`: a letter, in px, or "ch" in mono. */
export const Words = ({ of, wide, as }: { of: readonly number[]; wide: number | "ch"; as?: "figure" }) => of.map((letters, i) => <Fragment key={i}>{i > 0 && " "}<Hole w={wide === "ch" ? `${letters}ch` : Math.round(letters * wide)} as={as} /></Fragment>);

/** Where nothing answers the light is not drawn: then its place is the one it stands in. */
const isInSight = (node: HTMLElement) => { const { top, bottom } = (node.getClientRects().length ? node : node.parentElement!).getBoundingClientRect(); return top < innerHeight && bottom > 0; };
/** Where the light of the wait may stand, and what each place is told. */
const places = new Map<HTMLElement, { rank: number; tell: (isLit: boolean) => void }>();
let lit: HTMLElement | undefined;
let isChoosing = false;
/** One on the whole page: the best place of those in sight, and of two as good the first. What does not answer is said in the first one, whatever it is. Chosen once for all that came in the same image. */
function chooseLight() {
  if (isChoosing) return;
  isChoosing = true;
  queueMicrotask(() => {
    isChoosing = false;
    const all = [...places].map(([node, { rank }]) => ({ node, rank: rank + (isInSight(node) ? 0 : 20) }));
    const best = all.toSorted((a, b) => a.rank - b.rank || (a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1))[0]?.node;
    if (best === lit) return;
    if (lit) places.get(lit)?.tell(false);
    lit = best;
    if (best) places.get(best)!.tell(true);
  });
}

/** Over the place of what comes: the light of the wait, when it is this one's turn. It says when the wait is long, and its block when nothing answers. `rank`: a chart before a list, a list before anything else. */
export function Light({ rank, top = 0, bottom = 0, left = 0, right = 0 }: { rank: 0 | 1 | 2; top?: number | string; bottom?: number; left?: number; right?: number }) {
  const place = useRef<HTMLSpanElement>(null);
  const [isLit, setLit] = useState(false);
  const { isSlow, isPage, trouble, rests } = use(Awaited);
  const tell = use(Tell);
  const isShort = useShort();
  const isAway = trouble !== null && trouble !== undefined;
  const isStill = use(Place) === "settings";
  useLayoutEffect(() => {
    if (rests) return;
    const node = place.current!;
    places.set(node, { rank: isAway ? 0 : rank + 10, tell: (is) => { node.style.setProperty("--steps", String(Math.max(1, Math.round((node.offsetWidth + 64) / 6)))); setLit(is); } });
    chooseLight();
    // It gives the light back before the choice, or two places would say the same outage.
    return () => { places.delete(node); if (lit === node) { lit = undefined; setLit(false); } chooseLight(); };
  }, [rank, isAway, rests]);
  // Slid away, another place that is in sight has it. When none is, it stands still.
  useEffect(() => (isLit ? watch(place.current!, (seen) => { place.current?.toggleAttribute("data-seen", seen); if (!seen) chooseLight(); }) : undefined), [isLit]);
  useLayoutEffect(() => {
    // What is of one block alone is said by it, lit or not.
    if (!isLit || !tell || !trouble || !(trouble.away || isPage)) return;
    tell(trouble);
    return () => tell(null);
  }, [isLit, isPage, trouble, tell]);
  const isLong = isStill && isLit && isSlow === true && !trouble;
  useEffect(() => {
    if (!isLong) return;
    tellLong(true);
    return () => tellLong(false);
  }, [isLong]);
  return <span ref={place} data-light="" data-wait="" style={{ top, bottom, left, right }} aria-hidden="true">{isLit && !isShort && !isStill && <><i />{isSlow && !trouble && <b data-comes="">Still loading</b>}</>}</span>;
}

/** The baseline of a curve that has not come, along the bottom of its place. `tall`: the height of the chart over it, where the light of the wait may stand. */
export function Wire({ left = 0, right = 0, bottom = 0, tall }: { left?: number; right?: number; bottom?: number; tall?: number }) {
  return <><span data-wire="" data-wait="" style={{ left, right, bottom }} aria-hidden="true" />{tall !== undefined && <Light rank={0} left={left} right={right} bottom={bottom} top={`calc(100% - ${bottom + tall}px)`} />}</>;
}

const KEPT = "vigie-last";
/** More than there are lists. Past it the oldest is forgotten. */
const MOST = 600;
type Known = Record<string, unknown>;
let kept: Known | undefined;
const all = () => { try { return (kept ??= JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Known); } catch { return (kept ??= {}); } };
/** How many rows a list had, how wide a scale was, which blocks a page had, the last time on this machine: a wait has the shape of what it stands for. Counts, shapes and the names that stood on the page, never a figure. It is of whoever is signed in: `forgetTimes`. */
export const lastTime = <T = number,>(what: string): T | undefined => (typeof localStorage === "undefined" ? undefined : (all()[what] as T | undefined));
export function keepTime(what: string, value: unknown) {
  const known = all();
  if (JSON.stringify(known[what]) === JSON.stringify(value)) return;
  // The newest is the last.
  delete known[what];
  known[what] = value;
  for (const old of Object.keys(known).slice(0, -MOST)) delete known[old];
  try { localStorage.setItem(KEPT, JSON.stringify(known)); } catch { /* A private window may refuse. Then it is a guess, as the first time. */ }
}
/** The same thing on another page has another size: `of` it, here. */
export const onPage = (of: string) => `${of} ${typeof location === "undefined" ? "" : location.pathname.split("/", 3).join("/")}`;
/** A title may be the name of somebody: it is told from the others by a number, and is not kept. */
export const markOf = (name: string) => [...name].reduce((sum, letter) => (Math.imul(sum, 31) + letter.codePointAt(0)!) | 0, 7).toString(36);
/** The room it took the last time, as --last on it, for as long as something in it is still to come. What comes after it, and what it ends on, stay where they are. Its CSS says `:has([data-wait]) { width: var(--last, auto) }`. */
export function useSameRoom(node: HTMLElement | null, what: string | undefined, /** While its name is not known either: the last one of its kind. */ kin: string) {
  useLayoutEffect(() => {
    if (!node) return;
    const known = [...(what === undefined ? [] : [`${kin} ${markOf(what)}`]), kin].map(onPage);
    const last = lastTime(known[0]!);
    if (last) node.style.setProperty("--last", `${last}px`);
    let soon: ReturnType<typeof setTimeout> | undefined;
    const seen = new ResizeObserver(() => {
      clearTimeout(soon);
      soon = setTimeout(() => { if (what !== undefined && node.offsetWidth > 0 && !node.querySelector("[data-wait]")) for (const one of known) keepTime(one, Math.ceil(node.getBoundingClientRect().width)); }, 200);
    });
    seen.observe(node);
    return () => { clearTimeout(soon); seen.disconnect(); };
  }, [node, what, kin]);
}
/** Nobody is signed in any more: the next person here sees no name of the one before. `but`: what is of the machine, and not of a person. */
export function forgetTimes(but: readonly string[]) {
  kept = Object.fromEntries(Object.entries(all()).filter(([what]) => but.includes(what)));
  try { localStorage.setItem(KEPT, JSON.stringify(kept)); } catch { /* Nothing was kept either. */ }
}
export function useLastTime(what: string, value: number | undefined) {
  useEffect(() => { if (value !== undefined) keepTime(what, value); }, [what, value]);
}
/** The room of each count in a row of choices, in px, for the counts that have not come: what they took the last time. A choice that never had one takes none. */
export function useCounts(place: RefObject<HTMLElement | null>, label: string, counts: readonly (number | undefined)[]): readonly number[] {
  const what = `counts ${label}`;
  const said = counts.join();
  useEffect(() => {
    if (!/\d/.test(said)) return;
    const had = lastTime<number[]>(what) ?? [];
    const known = said.split(",");
    keepTime(what, [...place.current!.querySelectorAll("[role=tab], [role=radio]")].map((choice, i) => (known[i] ? Math.round((choice.querySelector("small")?.getBoundingClientRect().width ?? 0) * 10) / 10 : (had[i] ?? 0))));
  }, [place, what, said]);
  return lastTime<number[]>(what) ?? [];
}
/**
 * The plan of a page whose blocks depend on its answer: how many are loud, how many are quiet. `now`: the plan of the answer, undefined while it waits. Then it is the one of last time, and `first` before there was any.
 * `const plan = usePlan("jobs", data && planOf(data), { loud: 1, busy: 3 })`, and the page draws itself from the plan, waiting or not.
 */
export function usePlan<T>(page: string, now: T | undefined, first: T): T {
  const said = now === undefined ? undefined : JSON.stringify(now);
  useEffect(() => { if (said !== undefined) keepTime(`plan ${page}`, JSON.parse(said)); }, [page, said]);
  return now ?? lastTime<T>(`plan ${page}`) ?? first;
}
/** So many things of one kind are known by their own plan. */
const PLANS = 20;
/** The same for one thing of many, when each has another shape. undefined: it never stood on this machine, so nobody can say yet, and what would move is not drawn. */
export function usePlanOf<T>(page: string, id: string, now: T | undefined): T | undefined {
  const what = `plans ${page}`;
  const said = now === undefined ? undefined : JSON.stringify(now);
  useEffect(() => {
    if (said === undefined) return;
    const others = Object.entries(lastTime<Record<string, unknown>>(what) ?? {}).filter(([one]) => one !== id);
    keepTime(what, Object.fromEntries([...others.slice(1 - PLANS), [id, JSON.parse(said)]]));
  }, [what, id, said]);
  return now === undefined ? lastTime<Record<string, T>>(what)?.[id] : now;
}
