import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { follow } from "../lib/follow.ts";
import { Icon } from "./icon.tsx";
import css from "./order.module.css";

const moved = <T,>(list: readonly T[], from: number, to: number) => { const next = list.toSpliced(from, 1); next.splice(to, 0, list[from]!); return next; };

/**
 * A short list whose order is somebody's choice: the parts of a page, the charts on a phone. Each row is taken by its grip, or moved with the arrows while the grip has the focus. The others make room.
 * The row stays where it is in the page until it is let go, so nothing it holds is drawn again. Without `onOrder` it is only a list.
 */
export function Order<T>({ label, items, idOf, nameOf, onOrder, quiet, children }: { label: string; /** Its order is seldom changed: the grip shows under the pointer, in the margin. */ quiet?: boolean; items: readonly T[]; idOf: (item: T) => string; /** Said: "Move Payments". */ nameOf: (item: T) => string; onOrder?: (next: T[]) => void; children: (item: T, at: number) => ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [held, setHeld] = useState<{ from: number; to: number; by: number; tall: number } | null>(null);
  const take = (event: PointerEvent, from: number) => {
    if (event.button !== 0 || !onOrder) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).focus();
    // Where each row stood, on the page and not in the window: it may scroll meanwhile.
    const scroll = list.current!.closest<HTMLElement>("main, [data-scrolls]");
    const from0 = list.current!.getBoundingClientRect().top;
    const boxes = [...list.current!.children].map((one) => { const { top, height } = one.getBoundingClientRect(); return { top: top - from0, height }; });
    const [start, was] = [event.clientY, scroll?.scrollTop ?? 0];
    const mine = boxes[from]!;
    let last = from;
    follow(event.nativeEvent, {
      move(_, y) {
        const by = Math.max(-mine.top, Math.min(boxes.at(-1)!.top + boxes.at(-1)!.height - mine.height - mine.top, y - start + (scroll?.scrollTop ?? 0) - was));
        const middle = mine.top + by + mine.height / 2;
        const over = boxes.findIndex(({ top, height }) => middle < top + height);
        last = over < 0 ? boxes.length - 1 : over;
        setHeld({ from, to: last, by, tall: mine.height });
      },
      end(kept) { setHeld(null); if (kept && last !== from) onOrder(moved(items, from, last)); },
    }, scroll);
  };
  const step = (event: KeyboardEvent, from: number) => {
    const to = from + ({ ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0);
    if (to === from) return;
    event.preventDefault();
    event.stopPropagation();
    if (items[to]) onOrder?.(moved(items, from, to));
  };
  const shift = (at: number) => (!held ? 0 : at === held.from ? held.by : at > held.from && at <= held.to ? -held.tall : at < held.from && at >= held.to ? held.tall : 0);
  return (
    <ul ref={list} data-piece="lines" className={css.order} data-moving={held !== null || undefined} data-quiet={quiet || undefined} aria-label={label}>
      {items.map((item, at) => (
        <li key={idOf(item)} data-held={held?.from === at || undefined} style={{ "--by": `${shift(at)}px` } as CSSProperties}>
          {onOrder && <button type="button" className={css.grip} aria-label={`Move ${nameOf(item)}`} onPointerDown={(event) => take(event, at)} onKeyDown={(event) => step(event, at)}><Icon name="drag" /></button>}
          {children(item, at)}
        </li>
      ))}
    </ul>
  );
}
