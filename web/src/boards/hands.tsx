import { type KeyboardEvent, type PointerEvent as Press, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { newId, type Tile } from "../../../server/boards/board.ts";
import { aim, changedIn, type Cross, draw, even, HIGH, letGo, type Line, neighbour, order, place, type Placed, pull, type Rect, type Sheet, type Side, sized, type Target } from "../../../server/boards/sheet.ts";
import type { Doc, Op } from "../../../server/boards/steps.ts";
import { Empty } from "../kit/index.ts";
import read from "./board.module.css";
import css from "./builder.module.css";
import { follow, rested } from "@web/lib/follow.ts";
import { at, boxOf, useWidth } from "./sheet.tsx";
import { Asked } from "./tile.tsx";

export type Doing = (op: Op, more?: { /** More of the same is one step. */ key?: string }) => void;
/** Takes a chart that is not on the board yet. */
export type Take = (event: PointerEvent, tile: Tile, /** A finger rested on it. */ atOnce: boolean) => void;
/** While something is in the hand, the board is this one. It becomes a step when the hand lets go. */
type Live = { sheet: Sheet; lifted?: string[]; fresh?: Tile[]; pulled?: string; guides?: { x: number; y: number; h: number }[]; lasso?: Rect };

/** What is in the hand is as large as a figure, whatever it was on the board. */
const CARD = { w: 200, h: HIGH.number };
const [MAGNET, START] = [7, 4];
const EASE = "cubic-bezier(.2, 0, 0, 1)";
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The board while it is edited: charts are taken, lines are pulled, and every gesture ends as one step. */
export function Hands({ doc, marks, chosen, onChoose, onDo, onSay, take }: { doc: Doc; /** The agent whose work a chart is. */ marks: ReadonlyMap<string, string>; chosen: readonly string[]; onChoose: (ids: string[]) => void; onDo: Doing; /** For who does not see it. */ onSay: (text: string) => void; take: RefObject<Take | null> }) {
  const scroll = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const W = useWidth(surface);
  const [live, setLive] = useState<Live | null>(null);
  const holding = useRef(false);

  const sheet = live?.sheet ?? doc.sheet;
  const own = useMemo(() => draw(doc.sheet, W), [doc.sheet, W]);
  const drawn = useMemo(() => (sheet === doc.sheet ? own : draw(sheet, W)), [sheet, doc.sheet, own, W]);
  const tileOf = (id: string) => doc.tiles[id] ?? live?.fresh?.find((tile) => tile.id === id);
  const nameOf = (id: string) => doc.tiles[id]?.title || "Chart";
  const here = (x: number, y: number) => { const box = surface.current!.getBoundingClientRect(); return { x: x - box.left, y: y - box.top }; };
  const inOrder = (ids: readonly string[]) => order(doc.sheet).filter((id) => ids.includes(id));

  // A finger that holds a chart must not scroll the page. Only a listener that is not passive can say so.
  useEffect(() => {
    const stay = (event: TouchEvent) => { if (holding.current && event.cancelable) event.preventDefault(); };
    window.addEventListener("touchmove", stay, { passive: false });
    return () => window.removeEventListener("touchmove", stay);
  }, []);

  // The button that opened this is gone. Whoever came with the keys goes on from the charts.
  useEffect(() => {
    if (document.activeElement === document.body) scroll.current?.focus({ preventScroll: true });
  }, []);

  // One that was just added, or copied out of sight, comes into view.
  const [last] = chosen.slice(-1);
  useEffect(() => {
    const [view, box] = [scroll.current, last && own.rects.get(last)];
    if (!view || !box || live || (box.y < view.scrollTop + view.clientHeight - 40 && box.y + box.h > view.scrollTop + 40)) return;
    view.scrollTo({ top: box.y - Math.max(24, (view.clientHeight - box.h) / 2), behavior: isStill() ? "auto" : "smooth" });
    // Only when another one is selected: a board that is scrolled by hand stays where it is.
  }, [last]);

  // ── A chart in the hand ──
  /** `grab`: where the card is held, from its corner. `fresh`: not on the board yet, from the rail or as copies. `atOnce`: a finger rested, there is no move to wait for. */
  const lift = (event: PointerEvent, ids: string[], grab: { x: number; y: number }, { fresh, atOnce = false }: { fresh?: Tile[]; atOnce?: boolean } = {}) => {
    const band = `band-${newId()}`;
    let target: Target | null = null;
    let up = false;
    const placed = (hold: boolean) => (target ? place(doc.sheet, ids, target, { band, hold }) : null);
    holding.current = atOnce;
    follow(event, {
      move(x, y) {
        if (!up) {
          if (!atOnce && Math.hypot(x - event.clientX, y - event.clientY) < START) return;
          up = holding.current = true;
          flushSync(() => setLive({ sheet: doc.sheet, lifted: ids, fresh }));
        }
        if (card.current) card.current.style.transform = `translate(${x - grab.x}px, ${y - grab.y}px)`;
        const view = scroll.current!.getBoundingClientRect();
        const isOver = x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
        const next = isOver ? aim(own, doc.sheet, W, here(x, y), ids) : null;
        if (JSON.stringify(next) === JSON.stringify(target)) return;
        target = next;
        setLive({ sheet: placed(true) ?? doc.sheet, lifted: ids, fresh });
      },
      end(kept) {
        holding.current = false;
        if (!up) return;
        const next = kept ? placed(false) : null;
        if (next && target) {
          land(draw(letGo(next), W).rects.get(ids[0]!));
          onDo(fresh ? { do: "add", all: [{ tiles: fresh, at: target, band }] } : { do: "move", ids, at: target, band });
          onChoose(ids);
        }
        setLive(null);
      },
    }, scroll.current);
  };
  /** The card goes to its place, and the place is it. */
  const land = (to: Rect | undefined) => {
    if (!card.current || !to || isStill()) return;
    const [copy, box] = [card.current.cloneNode(true) as HTMLElement, surface.current!.getBoundingClientRect()];
    card.current.parentElement!.append(copy);
    copy.animate([{}, { transform: `translate(${box.left + to.x}px, ${box.top + to.y}px)`, width: `${to.w}px`, height: `${to.h}px`, opacity: 0 }], { duration: 170, easing: EASE }).finished.then(() => copy.remove(), () => copy.remove());
  };
  useEffect(() => { take.current = (event, tile, atOnce) => lift(event, [tile.id], { x: 150, y: 48 }, { fresh: [tile], atOnce }); });

  const press = (event: Press, id: string) => {
    if (event.button !== 0) return;
    const { nativeEvent: first } = event;
    const isTouch = event.pointerType === "touch";
    if (!isTouch) event.preventDefault();
    scroll.current?.focus({ preventScroll: true });
    const toggle = () => onChoose(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id]);
    if (event.shiftKey) return lasso(first, toggle);
    if (event.metaKey || event.ctrlKey) return toggle();
    const ids = chosen.includes(id) ? inOrder(chosen) : [id];
    const box = event.currentTarget.getBoundingClientRect();
    const grab = { x: Math.max(16, Math.min(CARD.w - 16, ((event.clientX - box.left) / box.width) * CARD.w)), y: Math.max(16, Math.min(CARD.h - 16, ((event.clientY - box.top) / box.height) * CARD.h)) };
    // A finger taps, holds or scrolls: it is not known yet which.
    if (isTouch) return rested(first, () => { onChoose(ids); lift(first, ids, grab, { atOnce: true }); }, () => onChoose([id]));
    if (!chosen.includes(id)) onChoose([id]);
    // With ⌥, what leaves with the hand is a copy.
    if (event.altKey) { const fresh = ids.map((one): Tile => ({ ...doc.tiles[one]!, id: newId() })); return lift(first, fresh.map((tile) => tile.id), grab, { fresh }); }
    lift(first, ids, grab);
    // Several are selected and one is pressed: it is the one, unless they were moved.
    if (chosen.length > 1 && chosen.includes(id)) window.addEventListener("pointerup", (end) => { if (Math.hypot(end.clientX - first.clientX, end.clientY - first.clientY) < START) onChoose([id]); }, { once: true });
  };

  // ── Several, with a drag ──
  const lasso = (event: PointerEvent, pressed: () => void) => {
    const from = here(event.clientX, event.clientY);
    let up = false;
    follow(event, {
      move(x, y) {
        if (!up && Math.hypot(x - event.clientX, y - event.clientY) < START) return;
        up = true;
        const to = here(x, y);
        const box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
        onChoose([...own.rects].filter(([, one]) => one.x < box.x + box.w && one.x + one.w > box.x && one.y < box.y + box.h && one.y + one.h > box.y).map(([id]) => id));
        setLive({ sheet: doc.sheet, lasso: box });
      },
      end(kept) { setLive(null); if (kept && !up) pressed(); },
    }, scroll.current);
  };

  // ── A line in the hand, or all that meet ──
  const drag = (event: Press, id: string, v: readonly Line[], h: readonly Line[]) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const [across, down] = [v[0], h[0]];
    const start = { x: event.clientX, y: event.clientY + (scroll.current?.scrollTop ?? 0) };
    let next = doc.sheet;
    follow(event.nativeEvent, {
      move(x, y, now) {
        const wanted = { x: (across?.x ?? 0) + x - start.x, y: (down?.y ?? 0) + y + (scroll.current?.scrollTop ?? 0) - start.y };
        if (!now.metaKey && !now.ctrlKey) caught(wanted, own, W, v, h);
        next = doc.sheet;
        for (const line of v) next = pull(next, W, line.at, wanted.x - line.x);
        for (const line of h) next = pull(next, W, line.at, wanted.y - line.y);
        const after = draw(next, W);
        const mine = after.lines.find((line) => line.id === across?.id);
        // What it lines up with lights up as well.
        const guides = mine ? after.lines.filter((line) => line.dir === "v" && line.x === mine.x && !v.some((one) => one.id === line.id)) : [];
        setLive({ sheet: next, pulled: id, guides });
      },
      end(kept) {
        setLive(null);
        const bands = changedIn(doc.sheet, next);
        if (kept && bands.length && JSON.stringify(next) !== JSON.stringify(doc.sheet)) onDo({ do: "size", bands });
      },
    }, h.length ? scroll.current : null);
  };
  const equal = (line: Line) => { const bands = changedIn(doc.sheet, even(doc.sheet, line.at)); if (bands.length) onDo({ do: "size", bands }); };

  // ── The same, with keys ──
  const onKeyDown = (event: KeyboardEvent) => {
    const side = SIDES[event.key];
    if (!side || event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const id = chosen.at(-1);
    if (!id || !own.rects.has(id)) { const [first] = order(doc.sheet); if (first) { onChoose([first]); onSay(nameOf(first)); } return; }
    if (event.altKey && event.shiftKey) {
      const line = linesOf(own, id);
      const [after, before] = side === "left" || side === "right" ? [line.right, line.left] : [line.bottom, line.top];
      const pulled = after ?? before;
      if (!pulled) return;
      const step = (side === "left" || side === "right" ? W / 24 : 24) * (side === "right" || side === "bottom" ? 1 : -1) * (after ? 1 : -1);
      const bands = changedIn(doc.sheet, pull(doc.sheet, W, pulled.at, step));
      onDo({ do: "size", bands }, { key: `size:${id}` });
      const box = draw(sized(doc.sheet, bands), W).rects.get(id)!;
      return onSay(`${nameOf(id)}, ${Math.round((box.w / W) * 100)}% wide, ${box.h} pixels high`);
    }
    const near = neighbour(own, id, side);
    if (event.altKey) {
      const ids = inOrder(chosen);
      const to: Target | null = near ? { beside: [near], side: side === "right" ? "right" : "left" } : side === "bottom" ? { under: doc.sheet.at(-1)!.id } : side === "top" ? { under: null } : null;
      if (!to) return;
      onDo({ do: "move", ids, at: to, band: `band-${newId()}` });
      return onSay(near ? `${nameOf(id)}, ${side === "right" ? "after" : "before"} ${nameOf(near)}` : `${nameOf(id)}, ${side === "bottom" ? "last" : "first"}`);
    }
    if (!near) return;
    onChoose(event.shiftKey ? [...chosen.filter((one) => one !== near), near] : [near]);
    onSay(nameOf(near));
    show(own.rects.get(near)!);
  };
  const show = ({ y, h }: Rect) => {
    const view = scroll.current!;
    if (y < view.scrollTop) view.scrollTop = y - 24;
    else if (y + h > view.scrollTop + view.clientHeight) view.scrollTop = y + h - view.clientHeight + 24;
  };

  const lifted = live?.lifted;
  const inHand = lifted && tileOf(lifted[0]!);
  const [only] = chosen;
  const handles = chosen.length === 1 && !lifted && !live?.lasso && drawn.rects.has(only!) ? { id: only!, box: drawn.rects.get(only!)!, ...linesOf(drawn, only!), from: linesOf(own, only!) } : null;
  return (
    <div ref={scroll} className={css.scroller} tabIndex={0} role="application" aria-label="Charts" data-board="" onKeyDown={onKeyDown} onContextMenu={(event) => { if (holding.current) event.preventDefault(); }} onPointerDown={(event) => { if (event.target === event.currentTarget || event.target === surface.current) onChoose([]); }}>
      <div ref={surface} className={`${read.sheet} ${css.hands}`} style={{ height: drawn.height }} data-moves={(!live || lifted) ? "" : undefined} data-holding={lifted ? "" : undefined}>
        {!live?.lifted && order(sheet).length === 0 && <div className={css.none}><Empty kind="boards" shape="chart">No chart yet</Empty></div>}
        {W > 0 && drawn.holes.map((hole) => <div key={`${hole.x}.${hole.y}`} className={`${read.tile} ${css.tile}`} data-place="" style={boxOf(hole)} />)}
        {/* Always in the same order: an element that changes its place in the page loses its movement. */}
        {W > 0 && [...drawn.rects].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([id, box]) => {
          const tile = tileOf(id);
          if (!tile) return null;
          const isUp = lifted?.includes(id);
          return (
            <div key={id} data-id={id} className={`${read.tile} ${css.tile}`} style={boxOf(box)} data-place={isUp ? "" : undefined} data-on={(!lifted && chosen.includes(id)) || undefined} role="group" aria-label={tile.title || "Chart"} onPointerDown={(event) => press(event, id)}>
              {!isUp && <Asked tile={tile} w={box.w} h={box.h} agent={marks.get(id)} editing />}
            </div>
          );
        })}
        {!lifted && drawn.lines.map((line) => <div key={line.id} className={css.line} data-line={line.id} data-dir={line.dir} data-pulled={live?.pulled === line.id || undefined} style={line.dir === "v" ? at(line, { height: line.h }) : at(line, { width: line.w })} onPointerDown={(event) => drag(event, line.id, line.dir === "v" ? [line] : [], line.dir === "h" ? [line] : [])} onDoubleClick={() => equal(line)} />)}
        {drawn.crosses.map((cross) => <span key={cross.id} className={`${read.cross} ${css.cross}`} data-cross={cross.id} data-pulls={lifted ? undefined : ""} style={at(cross)} onPointerDown={(event) => dragCross(event, cross)} />)}
        {live?.guides?.map((guide) => <span key={`${guide.x}.${guide.y}`} className={css.guide} style={at(guide, { height: guide.h })} />)}
        {!lifted && chosen.map((id) => { const box = drawn.rects.get(id); return box && <span key={id} className={css.on} style={around(box)} />; })}
        {handles && (
          <>
            {(handles.right ?? handles.left) && <span className={css.handle} data-pulls="width" style={at({ x: handles.right ? handles.right.x : handles.left!.x, y: handles.box.y + handles.box.h / 2 })} onPointerDown={(event) => { const line = handles.from.right ?? handles.from.left; if (line) drag(event, line.id, [line], []); }} />}
            {handles.bottom && <span className={css.handle} data-pulls="height" style={at({ x: handles.box.x + handles.box.w / 2, y: handles.bottom.y })} onPointerDown={(event) => { const line = handles.from.bottom; if (line) drag(event, line.id, [], [line]); }} />}
            {handles.bottom && (handles.right ?? handles.left) && <span className={css.handle} data-pulls="both" style={at({ x: handles.right ? handles.right.x : handles.left!.x, y: handles.bottom.y })} onPointerDown={(event) => { const line = handles.from.right ?? handles.from.left; if (line && handles.from.bottom) drag(event, "corner", [line], [handles.from.bottom]); }} />}
          </>
        )}
        {live?.lasso && <span className={css.lasso} style={boxOf(live.lasso)} />}
      </div>
      {inHand && <div ref={card} className={`${read.card} ${css.card}`} style={{ width: CARD.w, height: CARD.h }} aria-hidden="true"><Asked tile={inHand} {...CARD} editing />{lifted!.length > 1 && <b>{lifted!.length}</b>}</div>}
    </div>
  );
  function dragCross(event: Press, cross: Cross) { const mine = own.crosses.find(({ id }) => id === cross.id); if (mine && !lifted) drag(event, cross.id, mine.v, mine.h); }
}

const SIDES: Record<string, Side> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" };
/** Its outline lies on the four lines around it. */
const around = ({ x, y, w, h }: Rect) => { const [left, top] = [Math.max(0, x - 1), Math.max(0, y - 1)]; return boxOf({ x: left, y: top, w: x + w + 1 - left, h: y + h + 1 - top }); };

/** The line on each side of a chart. At the edge of the board there is none. */
function linesOf({ rects, lines }: Placed, id: string): Partial<Record<Side, Line>> {
  const box = rects.get(id);
  if (!box) return {};
  const beside = lines.filter(({ dir, y, h }) => dir === "v" && y <= box.y && y + h >= box.y + box.h);
  const over = lines.filter(({ dir, x, w }) => dir === "h" && x <= box.x && x + w >= box.x + box.w);
  return { left: beside.find(({ x }) => x === box.x - 1), right: beside.find(({ x }) => x === box.x + box.w), top: over.find(({ y }) => y === box.y - 1), bottom: over.find(({ y }) => y === box.y + box.h) };
}

/** A line catches on the others and on 24ths of the board, when it comes near. */
function caught(wanted: { x: number; y: number }, { lines, bands }: Placed, W: number, v: readonly Line[], h: readonly Line[]) {
  if (v.length) {
    const met = lines.find(({ dir, x, id }) => dir === "v" && Math.abs(x - wanted.x) <= MAGNET && !v.some((one) => one.id === id));
    const step = Math.round(wanted.x / (W / 24)) * (W / 24);
    if (met) wanted.x = met.x;
    else if (Math.abs(step - wanted.x) <= MAGNET) wanted.x = Math.round(step);
  }
  const [down] = h;
  if (!down) return;
  if (!("bottom" in down.at)) {
    const met = lines.find(({ dir, y, id }) => dir === "h" && Math.abs(y - wanted.y) <= MAGNET && !h.some((one) => one.id === id));
    if (met) wanted.y = met.y;
    return;
  }
  // As high as another band.
  const top = bands.find(({ id }) => id === (down.at as { band: string }).band)!.y;
  const met = bands.map((band) => top + band.h).find((y) => y !== down.y && Math.abs(y - wanted.y) <= MAGNET);
  if (met !== undefined) wanted.y = met;
}
