import { type KeyboardEvent, type MouseEvent, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { Icon } from "../kit/index.ts";
import { MapBlock, MapColumn } from "./block.tsx";
import { Camera, fitOf, isWhole, type View, viewOf } from "./camera.ts";
import type { City } from "./city.ts";
import css from "./map.module.css";
import type { Plan } from "./plan.ts";
import { type Inks, Wires } from "./wires.ts";

const INKS = ["ground", "wire", "blue", "bad", "badWire", "port", "wireDim", "blueDim", "badDim"] as const satisfies readonly (keyof Inks)[];
/** Under this size on the screen only the names are read, larger in the same blocks. */
const FAR = 0.6;
/** The small map: as wide as the city asks for, and what is wrong in it is never less than a few px. */
const SMALL = { least: 96, w: 180, h: 110, around: 10, mark: 3 };
const WAY = 90;

export interface Stage { /** Brings a block into the middle of the view. */ to: (id: string) => void }

/** The canvas: the ground, the wires, and the blocks over them on one layer that only its transform moves. */
export function MapStage({ ref, city, plan, chosen, lit, roadOf, first, covered, onPick, onMore, onLeave, onView }: {
  ref: Ref<Stage>; city: City; plan: Plan;
  /** The place that is read beside, a block or a line of one. */
  chosen?: string;
  /** The blocks and the wires that stay lit. null: all of them. */
  lit: ReadonlySet<string> | null;
  /** What would be lit for a block, while it is pointed at. */
  roadOf: (block: string) => ReadonlySet<string>;
  /** Where the reader left it, from the address, or else the block to open on. */
  first: View | string | null;
  /** So many px at the right are under the sheet. */
  covered: number;
  onPick: (place: string) => void; onMore: (block: string) => void; onLeave: () => void;
  /** The reader moved it, and it stands still. */
  onView: (view: View) => void;
}) {
  const [room, layer, canvas, percent, frame] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null), useRef<HTMLCanvasElement>(null), useRef<HTMLButtonElement>(null), useRef<SVGRectElement>(null)];
  const [camera, wires] = [useRef<Camera>(null), useRef<Wires>(null)];
  const [isAll, setAll] = useState(true);
  const size = { w: plan.width, h: plan.height };
  const drawn = useRef(plan);
  const opened = useRef(false);
  const pointed = useRef<string | null>(null);
  const now = useRef({ size, onView, covered, lit });
  useLayoutEffect(() => { now.current = { size, onView, covered, lit }; });

  useLayoutEffect(() => {
    const place = room.current!;
    const inks = [...place.querySelectorAll<HTMLElement>("[data-paint]")];
    const painted = new Wires(canvas.current!, () => Object.fromEntries(inks.map((one) => [one.dataset.paint, getComputedStyle(one).color])) as unknown as Inks);
    wires.current = painted;
    let soon: ReturnType<typeof setTimeout> | undefined;
    let sticks: { head: HTMLElement; top: number; room: number }[] = [];
    let known: Plan | undefined;
    const moved = new Camera(place, (view, byHand) => {
      const { size: map } = now.current;
      layer.current!.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
      painted.look(view);
      const isFar = view.z < FAR;
      if (place.hasAttribute("data-far") !== isFar) place.toggleAttribute("data-far", isFar);
      const z = String(Math.round(view.z * 10) / 10);
      if (place.style.getPropertyValue("--z") !== z) place.style.setProperty("--z", z);
      const said = `${Math.round(view.z * 100)}%`;
      percent.current!.textContent = said;
      percent.current!.ariaLabel = `${said}, real size`;
      const [w, h] = [place.clientWidth, place.clientHeight];
      frame.current?.setAttribute("x", String(-view.x / view.z));
      frame.current?.setAttribute("y", String(-view.y / view.z));
      frame.current?.setAttribute("width", String(w / view.z));
      frame.current?.setAttribute("height", String(h / view.z));
      setAll(isWhole({ w, h }, map, view));
      if (known !== drawn.current) { known = drawn.current; sticks = [...layer.current!.querySelectorAll<HTMLElement>("[data-sticks]")].map((head) => ({ head, top: head.parentElement!.offsetTop, room: head.parentElement!.offsetHeight - 200 })); }
      for (const { head, top, room: most } of sticks) head.style.transform = `translateY(${Math.min(most, Math.max(0, -view.y / view.z - top))}px)`;
      if (!byHand) return;
      // What goes by under a pointer that rests is not pointed at.
      if (pointed.current) { pointed.current = null; painted.light(now.current.lit); }
      clearTimeout(soon);
      soon = setTimeout(() => now.current.onView(view), 300);
    });
    camera.current = moved;
    const measured = () => {
      const [w, h] = [place.clientWidth, place.clientHeight];
      painted.room(w, h);
      moved.sizes({ w, h }, now.current.size);
      moved.set(moved.view);
    };
    const seen = new ResizeObserver(measured);
    seen.observe(place);
    // The canvas knows no variable: when the theme changes its colours are read again.
    const themed = new MutationObserver(() => painted.recolour());
    themed.observe(document.documentElement, { attributes: true });
    const kit = place.closest("[data-kit]");
    if (kit) themed.observe(kit, { attributes: true });
    return () => { clearTimeout(soon); seen.disconnect(); themed.disconnect(); moved.stop(); painted.stop(); opened.current = false; };
  }, [room, layer, canvas, percent, frame, camera, wires]);

  const roomOf = useCallback(() => ({ w: room.current!.clientWidth - now.current.covered, h: room.current!.clientHeight }), [room]);
  const to = useCallback((id: string, slowly = true) => {
    const box = drawn.current.boxes.get(id);
    if (!box) return;
    const view = viewOf(roomOf(), box, Math.max(1, camera.current!.view.z), drawn.current.rows);
    camera.current![slowly ? "go" : "set"](view);
  }, [roomOf, camera]);
  useImperativeHandle(ref, () => ({ to }), [to]);

  /* It opens on all of it when that can be read, and else on what is in trouble. */
  useLayoutEffect(() => {
    drawn.current = plan;
    const here = { w: room.current!.clientWidth, h: room.current!.clientHeight };
    camera.current!.sizes(here, { w: plan.width, h: plan.height });
    wires.current!.show(plan);
    if (opened.current) return camera.current!.set(camera.current!.view);
    opened.current = true;
    const whole = fitOf(here, { w: plan.width, h: plan.height });
    if (first && typeof first === "object") camera.current!.set(first);
    else if (typeof first !== "string" || whole.z === 1) camera.current!.set(whole);
    else { camera.current!.set({ ...whole, z: 1 }); to(first, false); }
  }, [plan, first, to, room, camera, wires]);
  useEffect(() => { pointed.current = null; wires.current!.light(lit); }, [lit, wires]);
  /* Pointed at, a block shows its own road: the wires alone change, the blocks stay as they are. */
  const point = (target: EventTarget | null) => {
    if (lit) return;
    const id = target instanceof Element ? (target.closest<HTMLElement>("[data-block]")?.dataset.block ?? null) : null;
    if (id === pointed.current) return;
    pointed.current = id;
    wires.current!.light(id ? roadOf(id) : null);
  };

  /* What is chosen is never under the sheet, nor out of view. */
  useEffect(() => {
    const box = chosen && drawn.current.boxes.get(city.blockOf.get(chosen) ?? chosen);
    if (!box) return;
    const { x, y, z } = camera.current!.view;
    const [here, left, top] = [roomOf(), box.x * z + x, box.y * z + y];
    if (left < 0 || left + box.w * z > here.w || top < 0 || top + Math.min(box.h * z, 120) > here.h) camera.current!.go({ z, x: x + Math.min(0, here.w - 32 - (left + box.w * z)) + Math.max(0, 32 - left), y: y + Math.min(0, here.h - 32 - (top + Math.min(box.h * z, here.h - 64))) + Math.max(0, 32 - top) });
  }, [chosen, covered, city, roomOf, camera]);

  const press = (event: MouseEvent) => {
    const on = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-pick], [data-more]") : null;
    if (!on) return onLeave();
    if (on.dataset.more) onMore(on.dataset.more); else onPick(on.dataset.pick!);
  };
  const type = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const on = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-block]") : null;
    const [dx = 0, dy = 0] = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key] ?? [];
    if (event.key === "Escape") { onLeave(); return; }
    if (event.key === "+" || event.key === "=") camera.current!.zoom(1.25, undefined, true);
    else if (event.key === "-") camera.current!.zoom(0.8, undefined, true);
    else if (event.key === "0") fit();
    else if (dy && on) {
      // Inside a block they go from line to line.
      const all = [...on.querySelectorAll<HTMLElement>("button")];
      all[all.indexOf(document.activeElement as HTMLElement) - dy]?.focus({ preventScroll: true });
    } else if (dx || dy) camera.current!.pan(dx * WAY, dy * WAY);
    else return;
    event.preventDefault();
  };
  const fit = () => camera.current!.go(fitOf(roomOf(), { w: plan.width, h: plan.height }), true);
  /** A block that is reached with the keyboard comes into view. */
  const focused = (event: { target: EventTarget }) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(":focus-visible")) return;
    room.current!.scrollTo(0, 0);
    const id = event.target.closest<HTMLElement>("[data-block]")?.dataset.block;
    const box = id && plan.boxes.get(id);
    if (!box) return;
    const { x, y, z } = camera.current!.view;
    if (box.x * z + x < 0 || box.y * z + y < 0 || (box.x + box.w) * z + x > roomOf().w || (box.y + 42) * z + y > roomOf().h) to(id);
  };

  const scale = Math.min((SMALL.w - 2 * SMALL.around) / plan.width, (SMALL.h - 2 * SMALL.around) / plan.height);
  const wide = Math.max(SMALL.least, Math.round(plan.width * scale) + 2 * SMALL.around);
  const across = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const { z } = camera.current!.view;
    const at = { x: (event.clientX - left - SMALL.around) / scale, y: (event.clientY - top - SMALL.around) / scale };
    camera.current!.pan(roomOf().w / 2 - at.x * z - camera.current!.view.x, roomOf().h / 2 - at.y * z - camera.current!.view.y);
  };
  const shown = city.blockOf.get(chosen ?? "") ?? chosen;
  const isDim = (id: string) => lit !== null && !lit.has(id);
  const columns = [...plan.called.map((one, i) => ({ ...one, isLast: i === plan.called.length - 1 })), ...plan.shared.map((one, i) => ({ ...one, isLast: i === plan.shared.length - 1 }))];
  const along = new Set(columns.map(({ column }) => column.block.id));
  // What is wrong is drawn last, over its neighbours. Of what runs along the streets only the parts where it is.
  const marks = [...[...plan.boxes].map(([id, box]) => ({ id, box, isBad: !along.has(id) && (city.blocks.get(id)!.bad || city.blocks.get(id)!.rows.some(({ bad }) => bad)) })), ...plan.shared.flatMap(({ column, parts }) => [...parts].flatMap(([street, box]) => (column.parts.get(street)!.bad ? [{ id: `${column.block.id} ${street}`, box, isBad: true }] : [])))].toSorted((a, b) => Number(a.isBad) - Number(b.isBad));
  return (
    <div className={css.stage}>
      <div ref={room} className={css.room} role="group" aria-label="Map" onClick={press} onPointerMove={(event) => { if (event.pointerType === "mouse" && !event.buttons) point(event.target); }} onPointerLeave={() => point(null)} onKeyDown={type} onFocus={focused} onDoubleClick={(event) => { const id = event.target instanceof Element && event.target.closest<HTMLElement>("[data-block]")?.dataset.block; if (id) to(id); }}>
        <canvas ref={canvas} aria-hidden="true" />
        {INKS.map((ink) => <i key={ink} data-paint={ink} hidden />)}
        <div ref={layer} className={css.layer} style={{ width: plan.width, height: plan.height }}>
          {columns.map(({ column, box, parts, isLast }) => <MapColumn key={column.block.id} column={column} box={box} places={parts} isOn={shown === column.block.id} isLast={isLast} lit={lit} />)}
          {[...plan.boxes].map(([id, box]) => !along.has(id) && <MapBlock key={id} block={city.blocks.get(id)!} box={box} isDim={isDim(id)} isOn={shown === id} />)}
        </div>
      </div>
      <div className={css.zoom}>
        <button type="button" data-sign="" aria-label="Zoom out" onClick={() => camera.current!.zoom(0.8, undefined, true)}><Icon name="minus" size={9} /></button>
        <button ref={percent} type="button" onClick={() => camera.current!.zoom(1 / camera.current!.view.z, undefined, true)} />
        <button type="button" data-sign="" aria-label="Zoom in" onClick={() => camera.current!.zoom(1.25, undefined, true)}><Icon name="plus" size={9} /></button>
        <button type="button" data-on={isAll || undefined} onClick={fit}>Fit</button>
      </div>
      {!isAll && (
        <svg className={css.small} style={{ right: covered + 16 }} width={wide} height={SMALL.h} aria-hidden="true" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); across(event); }} onPointerMove={(event) => { if (event.buttons) across(event); }}>
          <g transform={`translate(${SMALL.around} ${SMALL.around}) scale(${scale})`}>
            {marks.map(({ id, box: { x, y, w, h }, isBad }) => <rect key={id} x={x} y={y} width={isBad ? Math.max(w, SMALL.mark / scale) : w} height={isBad ? Math.max(h, SMALL.mark / scale) : h} data-along={along.has(id) || undefined} data-bad={isBad || undefined} data-on={shown === id || undefined} />)}
            <rect ref={frame} data-frame="" />
          </g>
        </svg>
      )}
    </div>
  );
}
