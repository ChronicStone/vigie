import type { Span } from "./scale.ts";

/** What the charts of a group draw at this instant of a zoom. */
export interface Frame { view: Span; from: Span; to: Span; done: number }

export interface Cursor { at: number; /** The chart under the pointer. The others follow. */ owner: string }
export interface Drag { from: number; to: number; owner: string }

const ZOOM = 320;
const same = (a: Span, b: Span) => a[0] === b[0] && a[1] === b[1];

/**
 * One moment for a whole page. A move of the cursor never renders React: each chart moves its own cursor layer,
 * all in the same animation frame. A zoom does render, because every mark moves.
 */
export class Clock {
  frame: Frame;
  cursor: Cursor | null = null;
  drag: Drag | null = null;
  #frames = new Set<() => void>();
  #cursors = new Set<() => void>();
  #painting = 0;
  #zooming = 0;

  constructor(span: Span) {
    this.frame = { view: span, from: span, to: span, done: 1 };
  }

  onFrame = (listener: () => void) => {
    this.#frames.add(listener);
    return () => void this.#frames.delete(listener);
  };
  onCursor = (listener: () => void) => {
    this.#cursors.add(listener);
    return () => void this.#cursors.delete(listener);
  };

  point(cursor: Cursor | null, drag: Drag | null = null) {
    this.cursor = cursor;
    this.drag = drag;
    this.#painting ||= requestAnimationFrame(() => {
      this.#painting = 0;
      for (const paint of this.#cursors) paint();
    });
  }

  go(to: Span) {
    if (same(to, this.frame.to)) return;
    cancelAnimationFrame(this.#zooming);
    const from = this.frame.view;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const began = performance.now();
    const move = (now: number) => {
      const time = still ? 1 : Math.min(1, Math.max(0, (now - began) / ZOOM));
      const done = 1 - (1 - time) ** 4;
      this.frame = { view: time === 1 ? to : [from[0] + (to[0] - from[0]) * done, from[1] + (to[1] - from[1]) * done], from, to, done };
      for (const listener of this.#frames) listener();
      if (time < 1) this.#zooming = requestAnimationFrame(move);
    };
    move(began);
  }

  stop() {
    cancelAnimationFrame(this.#painting);
    cancelAnimationFrame(this.#zooming);
    this.#painting = 0;
  }
}
