import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { HELD, type heldInPast } from "../../../server/triggers/limits.ts";
import type { Past } from "@server/api/triggers.ts";
import { date } from "../settings/words.ts";
import css from "./triggers.module.css";

export type Held = ReturnType<typeof heldInPast<Past>>[number];
const [HEIGHT, BASE, ROOM] = [336, 308, 283];

/** Two figures people count in, the higher one in reach of the tallest bar: 50 and 100. */
function ticksOf(top: number) {
  const known = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000];
  const at = known.findLastIndex((value) => value <= top);
  return known.slice(Math.max(0, at - 1), at + 1);
}

/** A month of what could have started it, as high as the customers each one met, and the line that decides. Low ones count: the scale is a square root. */
export function PastBars({ of, from, to, over, unit, onOver }: { /** Undefined while loading. */ of: readonly Held[] | undefined; from: number; to: number; over: number | undefined; unit: "customers" | "minutes"; /** The line moves: by hand, or with the arrow keys. */ onOver?: (over: number | undefined) => void }) {
  const box = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const [edge, setEdge] = useState(20);
  useLayoutEffect(() => {
    const node = box.current!;
    const measure = () => { setWidth(node.clientWidth); setEdge(Number.parseFloat(getComputedStyle(node).getPropertyValue("--k-edge")) || 20); };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  // While the line is held the scale stays still, or it would run away from the hand.
  const [still, setStill] = useState<number | null>(null);
  const top = still ?? Math.max(10, (over ?? 0) * 1.3, ...(of ?? []).map(({ size }) => size));
  const y = (size: number) => BASE - Math.sqrt(Math.min(size, top) / top) * ROOM;
  const scale = ticksOf(top).map((value) => ({ value, label: `${value.toLocaleString("en-GB")}${unit === "minutes" ? " min" : ""}` }));
  // The figures have their own room, so that no bar stands under one.
  const start = edge + Math.max(...scale.map(({ label }) => label.length)) * 7 + 12;
  const bar = Math.min(10, Math.max(1.5, ((width - edge - start) / Math.max(1, of?.length ?? 1)) * 0.7));
  const x = (at: number) => start + ((at - from) / (to - from)) * (width - edge - start - bar);
  const unitOf = (n: number) => (unit === "minutes" ? "min" : n === 1 ? "customer" : "customers");
  const set = (next: number) => { const whole = Math.max(0, Math.min(Math.round(next), Math.floor(top))); onOver?.(whole || undefined); };
  const move = (event: PointerEvent) => set((Math.max(0, BASE - (event.clientY - box.current!.getBoundingClientRect().top)) / ROOM) ** 2 * top);
  const onKeyDown = (event: KeyboardEvent) => {
    const now = over ?? 0;
    const by = Math.max(1, Math.round(now / 10));
    const way = { ArrowUp: by, ArrowRight: by, ArrowDown: -by, ArrowLeft: -by, PageUp: by * 5, PageDown: -by * 5 }[event.key];
    if (!way) return;
    event.preventDefault();
    set(now + way);
  };
  const line = y(over ?? 0);
  return (
    <figure ref={box} className={css.past} style={{ height: HEIGHT }} aria-label="The last 30 days">
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {of && scale.map(({ value, label }) => <g key={value}><path className={css.grid} d={`M0 ${Math.round(y(value)) + 0.5}H${width}`} /><text x={edge} y={Math.round(y(value)) - 7}>{label}</text></g>)}
          {of?.map((one) => <rect key={one.id} data-held={one.held ?? undefined} x={x(one.at)} y={Math.min(BASE - 2, y(one.size))} width={bar} height={Math.max(2, BASE - y(one.size))}><title>{`${one.title}, ${one.size.toLocaleString("en-GB")} ${unitOf(one.size)}, ${date(one.at)}${one.held ? `, ${HELD[one.held].toLowerCase()}` : ""}`}</title></rect>)}
          <path className={css.axis} d={`M0 ${BASE + 0.5}H${width}`} />
          {of && <><text x={start} y={HEIGHT - 9}>{date(from)}</text><text x={width - edge} y={HEIGHT - 9} textAnchor="end">Now</text></>}
        </svg>
      )}
      {onOver && (
        <button
          type="button" role="slider" aria-label="Customers it takes" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={Math.round(top)} aria-valuenow={over ?? 0} aria-valuetext={over === undefined ? "Any" : `Over ${over}`}
          className={css.line} style={{ top: line }} onKeyDown={onKeyDown}
          onPointerDown={(event) => { event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); setStill(top); }}
          onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && move(event)}
          onPointerUp={() => setStill(null)} onPointerCancel={() => setStill(null)}
        ><i /><span>{over === undefined ? "Any" : `${over.toLocaleString("en-GB")} ${unitOf(over)}`}</span></button>
      )}
    </figure>
  );
}
