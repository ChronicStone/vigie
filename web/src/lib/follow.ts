const EDGE = 56;
type On = { move: (x: number, y: number, event: PointerEvent) => void; /** `kept`: the hand let go. Otherwise Escape, or the system took it away. */ end: (kept: boolean) => void };

/** Follows a hand until it lets go. Once a frame, however often the mouse speaks. Near the edge of `scroll`, the page comes along. */
export function follow(event: PointerEvent, { move, end }: On, scroll?: HTMLElement | null) {
  let last = event;
  let frame = 0;
  let moved = true;
  const tick = () => {
    if (scroll && Math.abs(last.clientY - event.clientY) > 24) {
      const { top, bottom } = scroll.getBoundingClientRect();
      const over = last.clientY < top + EDGE ? last.clientY - top - EDGE : last.clientY > bottom - EDGE ? last.clientY - bottom + EDGE : 0;
      if (over) {
        const was = scroll.scrollTop;
        scroll.scrollTop += Math.max(-18, Math.min(18, over / 3));
        moved ||= scroll.scrollTop !== was;
      }
    }
    if (moved) {
      moved = false;
      move(last.clientX, last.clientY, last);
    }
    frame = requestAnimationFrame(tick);
  };
  const stop = (kept: boolean) => {
    cancelAnimationFrame(frame);
    if (kept && moved) move(last.clientX, last.clientY, last);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    end(kept);
  };
  const isOurs = (next: PointerEvent) => next.pointerId === event.pointerId;
  const onMove = (next: PointerEvent) => { if (isOurs(next)) { last = next; moved = true; } };
  const onUp = (next: PointerEvent) => { if (isOurs(next)) { last = next; moved = true; stop(true); } };
  const onCancel = (next: PointerEvent) => { if (isOurs(next)) stop(false); };
  const onKey = (press: KeyboardEvent) => { if (press.key === "Escape") { press.preventDefault(); press.stopPropagation(); stop(false); } };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
  frame = requestAnimationFrame(tick);
}

const [HELD, STILL] = [260, 8];
/** A finger scrolls the page, unless it rests first: then what is under it is in the hand. `tapped`: it left before that. */
export function rested(event: PointerEvent, held: () => void, tapped: () => void) {
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", stop);
  };
  const onMove = (next: PointerEvent) => { if (Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > STILL) stop(); };
  const onUp = () => { stop(); tapped(); };
  const timer = setTimeout(() => { stop(); held(); }, HELD);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", stop);
}
