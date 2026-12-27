import type { Ribbon, Sheet } from "./flow.ts";

/** What travels along a path that is followed: over each ribbon in turn, and there it stays when it is stuck. */
export interface Trip { hops: readonly string[]; stuck: boolean }
export interface Inks { blue: string; red: string; lit: string }
interface Lane { one: Ribbon; path: Path2D; ys: Float32Array; ink: "blue" | "red"; lit: number; side: number; rows: number; gap: number; seed: number }

const STEPS = 96;
/** px a second. */
const PACE = 46;
const [HOP, REST] = [0.8, 0.22];
/** The same number for the same square, so it does not tremble. */
const chance = (a: number, b: number) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
const ease = (part: number) => part * part * (3 - 2 * part);

const heightAt = ({ x0, y0, x1, y1, via }: Ribbon, x: number) =>
  !via ? y0 + (y1 - y0) * ease((x - x0) / (x1 - x0)) : x < via.x ? y0 + (via.y - y0) * ease((x - x0) / (via.x - x0)) : via.y + (y1 - via.y) * ease((x - via.x) / (x1 - via.x));

/** The ribbons: one canvas for their bands, drawn when something changes, and one for the squares, drawn at each frame. Every position is worked out once. */
export class Ribbons {
  private lanes: Lane[] = [];
  private lit: ReadonlySet<string> | null = null;
  private trip: Trip | null = null;
  private began = 0;
  private frame = 0;
  private stale = true;
  private last = 0;
  private width = 0;
  private height = 0;
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)");
  constructor(private readonly bands: HTMLCanvasElement, private readonly squares: HTMLCanvasElement, private readonly inks: () => Inks) {
    this.frame = requestAnimationFrame(this.draw);
  }
  destroy() { cancelAnimationFrame(this.frame); }

  show({ ribbons, width, height }: Sheet) {
    const was = new Map(this.lanes.map(({ one, lit }) => [one.id, lit]));
    [this.width, this.height] = [width, height];
    const ratio = Math.min(2, devicePixelRatio || 1);
    for (const canvas of [this.bands, this.squares]) {
      [canvas.width, canvas.height] = [Math.round(width * ratio), Math.round(height * ratio)];
      canvas.getContext("2d")!.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.lanes = ribbons.map((one, seed) => {
      const ys = Float32Array.from({ length: STEPS + 1 }, (_, i) => heightAt(one, one.x0 + ((one.x1 - one.x0) * i) / STEPS));
      const path = new Path2D();
      const long = one.x1 - one.x0;
      for (let i = 0; i <= STEPS; i++) path[i ? "lineTo" : "moveTo"](one.x0 + (long * i) / STEPS, ys[i]! - one.w / 2);
      for (let i = STEPS; i >= 0; i--) path.lineTo(one.x0 + (long * i) / STEPS, ys[i]! + one.w / 2);
      path.closePath();
      return { one, path, ys, ink: one.bad ? "red" : "blue", lit: was.get(one.id) ?? 1, side: one.w > 7 ? 4 : one.w > 3.5 ? 3 : 2, rows: Math.max(1, Math.floor(one.w / 8)), gap: Math.max(12, 170 / one.w), seed };
    });
    this.stale = true;
  }
  /** Only these stay lit. null: all of them. */
  light(lit: ReadonlySet<string> | null) { this.lit = lit; this.stale = true; }
  follow(trip: Trip | null) { this.trip = trip; this.began = 0; }
  recolour() { this.stale = true; }

  private readonly draw = (now: number) => {
    this.frame = requestAnimationFrame(this.draw);
    const passed = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const inks = this.inks();
    let moving = false;
    for (const lane of this.lanes) {
      const wanted = !this.lit || this.lit.has(lane.one.id) ? 1 : 0;
      if (lane.lit === wanted) continue;
      lane.lit = Math.abs(wanted - lane.lit) < 0.02 ? wanted : lane.lit + (wanted - lane.lit) * Math.min(1, passed * 18);
      moving = true;
    }
    if (this.stale || moving) this.drawBands(inks);
    if (!this.still.matches || this.stale || moving) this.drawSquares(inks, this.still.matches ? 3 : now / 1000);
    this.stale = false;
  };

  private drawBands(inks: Inks) {
    const pen = this.bands.getContext("2d")!;
    pen.clearRect(0, 0, this.width, this.height);
    for (const { one, path, ink, lit } of this.lanes) {
      const strong = this.lit ? 0.17 + 0.17 * lit : 0.17;
      if (one.dead) {
        pen.globalAlpha = 0.12 * (1 - lit) * 0.5 + 0.55 * lit;
        pen.strokeStyle = inks.red;
        pen.setLineDash([4, 5]);
        pen.stroke(path);
        pen.setLineDash([]);
        continue;
      }
      pen.globalAlpha = strong * (0.14 + 0.86 * lit);
      pen.fillStyle = inks[ink];
      pen.fill(path);
    }
    pen.globalAlpha = 1;
  }

  private drawSquares(inks: Inks, time: number) {
    const pen = this.squares.getContext("2d")!;
    pen.clearRect(0, 0, this.width, this.height);
    let ink = "";
    const put = ({ one, ys, side }: Lane, along: number, off: number, colour: string, alpha: number, big = side) => {
      const at = along * STEPS;
      const i = Math.min(STEPS - 1, Math.floor(at));
      const y = ys[i]! + (ys[i + 1]! - ys[i]!) * (at - i) + off;
      if (colour !== ink) pen.fillStyle = ink = colour;
      pen.globalAlpha = alpha;
      pen.fillRect(one.x0 + along * (one.x1 - one.x0) - big / 2, y - big / 2, big, big);
    };
    for (const lane of this.lanes) {
      const { one, rows, gap, seed } = lane;
      const long = one.x1 - one.x0;
      if (one.dead || long <= 0) continue;
      const seen = (0.12 + 0.88 * lane.lit) * (this.trip && lane.lit > 0.5 ? 0.45 : 1);
      const top = -(rows - 1) * 4;
      if (one.waits) {
        // Packed against the door, one square for each that waits while they fit.
        const most = Math.floor((long * 0.86) / 8);
        const many = Math.min(one.waits, most * rows);
        const deep = Math.ceil(many / rows);
        for (let n = 0; n < many; n++) put(lane, 1 - (Math.floor(n / rows) * 8 + 7) / long, top + (n % rows) * 8, inks.red, (1 - (0.6 * Math.floor(n / rows)) / Math.max(1, deep)) * seen);
        continue;
      }
      const many = Math.ceil(long / gap);
      for (let row = 0; row < rows; row++) for (let n = 0; n < many; n++) {
        const along = ((n * gap + time * PACE + row * gap * 0.4 + seed * 13) % (many * gap)) / long;
        if (along > 1) continue;
        put(lane, along, top + row * 8, one.failed && chance(n, row + seed) < one.failed ? inks.red : inks.blue, (0.55 + 0.45 * chance(n, row)) * seen);
      }
    }
    if (this.trip?.hops.length) this.drawTrip(put, inks, time);
    pen.globalAlpha = 1;
  }

  /** One square goes along what is followed, from door to door. */
  private drawTrip(put: (lane: Lane, along: number, off: number, colour: string, alpha: number, big?: number) => void, inks: Inks, time: number) {
    const lanes = this.trip!.hops.flatMap((id) => this.lanes.find(({ one }) => one.id === id) ?? []);
    if (!lanes.length) return;
    this.began ||= time;
    const each = HOP + REST;
    const whole = lanes.length * each + (this.trip!.stuck ? 2.6 : 0.6);
    const at = this.still.matches ? lanes.length * each : (time - this.began) % whole;
    const hop = Math.min(lanes.length - 1, Math.floor(at / each));
    const ended = at >= lanes.length * each - REST;
    const along = ended ? 1 : Math.min(1, (at - hop * each) / HOP);
    const stuck = ended && this.trip!.stuck;
    const lane = lanes[hop]!;
    const long = lane.one.x1 - lane.one.x0;
    put(lane, Math.min(1 - 7 / long, ease(along)), 0, stuck ? inks.red : inks.lit, stuck ? 0.65 + 0.35 * Math.abs(Math.cos(time * 3)) : 1, 9);
  }
}
