import { useLayoutEffect, useRef, useState } from "react";
import css from "./trail.module.css";

export interface TrailPart {
  /** In ms. null: it is not over. */
  took: number | null;
  /** `bad`: something broke there. `end`: it is where one wanted them to come. */
  is?: "bad" | "end";
}

/** 5 min are 150 px. Beyond, twice as long is not twice as wide: one page left open would push out all the others. */
const [MINUTES_5, WIDE, LEAST, GAP] = [300_000, 150, 6, 2];
const widthOf = (took: number) => Math.round(Math.max(LEAST, took <= MINUTES_5 ? (took / MINUTES_5) * WIDE : WIDE * Math.sqrt(took / MINUTES_5)));
/** "+12", and what is before a word. */
const [MORE, BEFORE] = [34, 10];

interface Drawn { i: number; width: number }
/** The parts there is room for. The last ones fold, but never where something broke: that is what one looks for. `kept`: those, after "+12". */
export function folded(parts: readonly TrailPart[], room: number, more: number): { first: Drawn[]; kept: Drawn[]; over: number } {
  const most = Math.max(LEAST, room * 0.5);
  const all = parts.map(({ took }, i): Drawn => ({ i, width: Math.min(most, widthOf(took ?? 0)) }));
  const sum = (some: readonly Drawn[]) => some.reduce((total, { width }) => total + width + GAP, 0);
  if (!more && sum(all) <= room) return { first: all, kept: [], over: 0 };
  const free = room - MORE;
  const bad = all.filter(({ i }) => parts[i]!.is === "bad");
  // Too many broke for all to be seen: the first of them.
  while (bad.length > 1 && sum(bad) + LEAST + GAP > free) bad.pop();
  const keptAfter = (shown: number) => bad.filter(({ i }) => i >= shown);
  let shown = 0;
  while (shown < all.length && sum(all.slice(0, shown + 1)) + sum(keptAfter(shown + 1)) <= free) shown += 1;
  const kept = keptAfter(shown);
  const first = all.slice(0, shown || (kept[0] ? 0 : 1));
  return { first, kept, over: all.length - first.length - kept.length + more };
}

/** What someone did, one after the other, on one scale of time for a whole list: two blues in turn, red where it broke, the light one where it ended. More than there is room for folds into "+12", and what broke stays beside it. */
export function Trail({ parts, more = 0, says, after }: { parts: readonly TrailPart[]; /** Those that are not in `parts`. */ more?: number; /** The same in words. */ says: string; /** What came of it, in one word. */ after?: { says: string; bad?: boolean } }) {
  const place = useRef<HTMLSpanElement>(null);
  const word = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const node = place.current!;
    const tell = () => setRoom(Math.max(0, node.clientWidth - (word.current ? word.current.offsetWidth + BEFORE : 0)));
    tell();
    return measured(node, tell);
  }, [after?.says]);
  const { first, kept, over } = folded(parts, room, more);
  const drawn = ({ i, width }: Drawn) => <i key={i} data-is={parts[i]!.is ?? (i % 2 ? "even" : undefined)} data-open={parts[i]!.took === null || undefined} style={{ width }} />;
  return (
    <span ref={place} className={css.trail} role="img" aria-label={says} title={says}>
      {room > 0 && <>{first.map(drawn)}{over > 0 && <small>{`+${over}`}</small>}{kept.map(drawn)}</>}
      {after && <em ref={word} data-bad={after.bad || undefined}>{after.says}</em>}
    </span>
  );
}

/** One observer for all the rows of a list. */
const told = new WeakMap<Element, () => void>();
let eye: ResizeObserver | undefined;
function measured(node: Element, tell: () => void) {
  eye ??= new ResizeObserver((entries) => { for (const { target } of entries) told.get(target)?.(); });
  told.set(node, tell);
  eye.observe(node);
  return () => { eye!.unobserve(node); told.delete(node); };
}
