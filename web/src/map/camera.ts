/** Where the reader stands over the map: what is at 0,0 of the map is at x,y of the screen, `z` times its size. */
export interface View { x: number; y: number; z: number }
/** "-120,40,0.75" in an address. Anything else is no view. */
export function viewIn(at = ""): View | null { const [x = NaN, y = NaN, z = NaN] = at.split(",").map(Number); return [x, y, z].every(Number.isFinite) && z > 0 ? { x, y, z } : null; }
interface Size { w: number; h: number }
type Box = Size & { x: number; y: number };

const [LEAST, MOST] = [0.4, 1.5];
/** Of the empty edge of the map, so much may be out of view. */
const SPARE = 24;
/** So much of the map is always in sight. */
const KEPT = 120;
/** A press that moves less than this is a press. */
const STILL = 4;
const TIME = 260;
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

/** All of it in view, and never larger than it is. What does not fit at the least size stays out of view. */
export function fitOf(room: Size, map: Size): View {
  const z = clamp(Math.min(room.w / (map.w - 2 * SPARE), room.h / (map.h - 2 * SPARE)), LEAST, 1);
  // By its beginning when it is longer than the room.
  const at = (long: number, whole: number) => Math.max(-SPARE * z, Math.round((long - whole * z) / 2));
  return { z, x: at(room.w, map.w), y: Math.min(0, at(room.h, map.h)) };
}
/** Over the first row in view: the road that comes to it, and some air. */
const AIR = 44;
/** One block in the middle of the room, and the row it stands in from its beginning, so that nothing in it is cut. At the edge of the map it is beside the middle: the room is never empty while there is something to show. */
export function viewOf(room: Size, map: Size, { x, y, w, h }: Box, z: number, rows: readonly number[]): View {
  const row = rows.findLast((one) => one <= y) ?? y;
  const isLow = (y + Math.min(h, room.h / z) - row) * z > room.h - AIR;
  const within = (at: number, long: number, whole: number) => Math.round(whole * z > long ? clamp(at, long - whole * z, 0) : (long - whole * z) / 2);
  return { z, x: within(room.w / 2 - (x + w / 2) * z, room.w, map.w), y: Math.min(AIR, within(isLow && h * z < room.h ? room.h / 2 - (y + h / 2) * z : AIR - row * z, room.h, map.h)) };
}
/** Under this size the lines of a block are too small to be read at ease. */
const READS = 0.8;
/** What a map opens on: all of it when that can be read. Else the block in trouble, as large as the map fills the room. */
export function openingOf(room: Size, map: Size, box: Box | undefined, rows: readonly number[]): View {
  const whole = fitOf(room, map);
  return !box || whole.z >= READS ? whole : viewOf(room, map, box, clamp(Math.max(room.w / map.w, room.h / map.h), READS, 1), rows);
}
export const isWhole = (room: Size, map: Size, { x, y, z }: View) => x >= -SPARE - 1 && y >= -SPARE - 1 && x + map.w * z <= room.w + SPARE + 1 && y + map.h * z <= room.h + SPARE + 1;

/** Moves the view with a mouse, a trackpad, fingers or the keyboard, and says where it is at each image. React draws nothing meanwhile. */
export class Camera {
  view: View = { x: 0, y: 0, z: 1 };
  private room: Size = { w: 1, h: 1 };
  private map: Size = { w: 1, h: 1 };
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; moved: boolean } | null = null;
  private frame = 0;
  private readonly listening = new AbortController();
  /** `onView`: at each move. `byHand`: the reader did it, not the page. */
  constructor(private readonly place: HTMLElement, private readonly onView: (view: View, byHand: boolean) => void) {
    const on = <K extends keyof HTMLElementEventMap>(name: K, act: (event: HTMLElementEventMap[K]) => void, options: AddEventListenerOptions = {}) => place.addEventListener(name, act, { ...options, signal: this.listening.signal });
    on("wheel", this.wheel, { passive: false });
    on("pointerdown", this.down);
    on("pointermove", this.move);
    on("pointerup", this.up);
    on("pointercancel", this.lost);
    // After a drag the block under the pointer was not pressed.
    on("click", (event) => { if (this.press?.moved) { event.stopPropagation(); event.preventDefault(); } this.press = null; }, { capture: true });
  }
  stop() { this.listening.abort(); cancelAnimationFrame(this.frame); }

  sizes(room: Size, map: Size) { this.room = room; this.map = map; }
  set(view: View, byHand = false) {
    const z = clamp(view.z, LEAST, MOST);
    this.view = { z, x: clamp(view.x, KEPT - this.map.w * z, this.room.w - KEPT), y: clamp(view.y, KEPT - this.map.h * z, this.room.h - KEPT) };
    this.onView(this.view, byHand);
  }
  /** Goes there, and stops where the reader takes over. */
  go(to: View, byHand = false) {
    cancelAnimationFrame(this.frame);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return this.set(to, byHand);
    const [from, began] = [this.view, performance.now()];
    const next = (now: number) => {
      const part = 1 - (1 - clamp((now - began) / TIME, 0, 1)) ** 3;
      this.set({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, z: from.z + (to.z - from.z) * part }, byHand);
      if (part < 1) this.frame = requestAnimationFrame(next);
    };
    this.frame = requestAnimationFrame(next);
  }
  /** The point under the pointer stays under it. */
  zoom(by: number, at = { x: this.room.w / 2, y: this.room.h / 2 }, slowly = false) {
    const { x, y, z } = this.view;
    const next = clamp(z * by, LEAST, MOST);
    const to = { z: next, x: at.x - ((at.x - x) / z) * next, y: at.y - ((at.y - y) / z) * next };
    if (slowly) this.go(to, true); else { cancelAnimationFrame(this.frame); this.set(to, true); }
  }
  pan(dx: number, dy: number) { cancelAnimationFrame(this.frame); this.set({ ...this.view, x: this.view.x + dx, y: this.view.y + dy }, true); }

  private at({ clientX, clientY }: { clientX: number; clientY: number }) { const { left, top } = this.place.getBoundingClientRect(); return { x: clientX - left, y: clientY - top }; }
  private readonly wheel = (event: WheelEvent) => {
    event.preventDefault();
    const lines = event.deltaMode ? 16 : 1;
    if (event.ctrlKey || event.metaKey) this.zoom(Math.exp(-clamp(event.deltaY * lines, -60, 60) * 0.01), this.at(event));
    else this.pan(-(event.shiftKey ? event.deltaY : event.deltaX) * lines, event.shiftKey ? 0 : -event.deltaY * lines);
  };
  private readonly down = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    this.fingers.set(event.pointerId, this.at(event));
    if (this.fingers.size === 1) this.press = { ...this.at(event), moved: false };
  };
  private readonly move = (event: PointerEvent) => {
    const was = this.fingers.get(event.pointerId);
    if (!was) return;
    if (!event.buttons) return this.lost(event);
    const now = this.at(event);
    if (this.press && !this.press.moved && Math.hypot(now.x - this.press.x, now.y - this.press.y) < STILL) return;
    if (this.press && !this.press.moved) { this.press.moved = true; this.place.setPointerCapture(event.pointerId); this.place.dataset.held = ""; }
    const other = [...this.fingers].find(([id]) => id !== event.pointerId)?.[1];
    this.fingers.set(event.pointerId, now);
    if (!other) return this.pan(now.x - was.x, now.y - was.y);
    const apart = (one: { x: number; y: number }) => Math.max(8, Math.hypot(one.x - other.x, one.y - other.y));
    this.pan((now.x - was.x) / 2, (now.y - was.y) / 2);
    this.zoom(apart(now) / apart(was), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
  };
  private readonly up = (event: PointerEvent) => {
    this.fingers.delete(event.pointerId);
    if (!this.fingers.size) delete this.place.dataset.held;
  };
  /** It came up elsewhere, over another window: no press ends it. */
  private readonly lost = (event: PointerEvent) => { this.up(event); this.press = null; };
}
