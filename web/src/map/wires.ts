import type { View } from "./camera.ts";
import type { Plan, Wire } from "./plan.ts";

export interface Inks { ground: string; wire: string; blue: string; bad: string; badWire: string; port: string; /** The same, for what has nothing to do with the block that is chosen. */ wireDim: string; blueDim: string; badDim: string }
type Point = readonly [number, number];
type Lane = Wire & { /** From the start to each of its corners. */ along: number[]; long: number; /** Those that end together are counted from their end. */ late: number; gap: number; left: number; top: number; right: number; foot: number };

/** Between two dots of the ground, and px a second for what passes. */
const [STEP, PACE] = [24, 22];
const [SQUARE, PORT] = [4, 7];
/** These come from several places to one, the others go from one to several. */
const GATHERS = ({ from, to }: Wire) => from === "called" || to === "shared" || /^(caller|more:callers)/.test(from) || to.startsWith("queue");
/** At rest the squares need no more images than this. */
const CALM = 1000 / 30;

/** The more passes, the closer the squares. Three steps that are multiples of the first, so that on a road that several share they lie on the same squares. */
export const gapOf = (rate: number) => (rate >= 5 ? 8 : rate >= 1 ? 16 : 24);

/** The ground and the wires on one canvas as large as the room, drawn again where the view stands. Only what is in view is drawn. */
export class Wires {
  private lanes: Lane[] = [];
  private joins: Point[] = [];
  private lit: ReadonlySet<string> | null = null;
  private view: View = { x: 0, y: 0, z: 1 };
  private frame = 0;
  private stale = true;
  private last = 0;
  private w = 0;
  private h = 0;
  private colours: Inks | null = null;
  private readonly pen: CanvasRenderingContext2D;
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)");
  constructor(private readonly canvas: HTMLCanvasElement, private readonly inks: () => Inks) {
    this.pen = canvas.getContext("2d")!;
    this.frame = requestAnimationFrame(this.next);
  }
  stop() { cancelAnimationFrame(this.frame); }

  room(w: number, h: number) {
    const ratio = Math.min(2, devicePixelRatio || 1);
    [this.w, this.h] = [w, h];
    [this.canvas.width, this.canvas.height] = [Math.round(w * ratio), Math.round(h * ratio)];
    this.pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.stale = true;
  }
  show({ wires }: Pick<Plan, "wires">) {
    const order = { blue: 0, silent: 1, bad: 2 };
    this.lanes = wires.map((wire): Lane => {
      const along = [0];
      for (const [i, [x, y]] of wire.points.slice(1).entries()) along.push(along[i]! + Math.abs(x - wire.points[i]![0]) + Math.abs(y - wire.points[i]![1]));
      const [xs, ys] = [wire.points.map(([x]) => x), wire.points.map(([, y]) => y)];
      return { ...wire, along, long: along.at(-1)!, gap: wire.tone === "bad" ? 8 : gapOf(wire.rate), late: Math.round(along.at(-1)!) % 24, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), foot: Math.max(...ys) };
    }).toSorted((a, b) => order[a.tone] - order[b.tone]);
    // Where several come together on their way into the same block.
    const turns = Map.groupBy(this.lanes.filter(({ points }) => points.length > 3).map(({ to, points }) => ({ to, point: points.at(-2)! })), ({ to, point }) => `${to} ${point}`);
    this.joins = [...turns.values()].filter((those) => those.length > 1).map(([one]) => one!.point);
    this.stale = true;
  }
  look(view: View) { this.view = view; this.stale = true; }
  light(lit: ReadonlySet<string> | null) { this.lit = lit; this.stale = true; }
  recolour() { this.colours = null; this.stale = true; }

  private readonly next = (now: number) => {
    this.frame = requestAnimationFrame(this.next);
    if (!this.stale && (this.still.matches || now - this.last < CALM)) return;
    [this.stale, this.last] = [false, now];
    this.draw(this.still.matches ? 0 : now);
  };

  private draw(now: number) {
    const { pen, w, h, view: { x, y, z } } = this;
    const ink = (this.colours ??= this.inks());
    pen.clearRect(0, 0, w, h);
    // Far away every second dot of the ground is left out, so it stays as light.
    const step = STEP * z * (z < 0.6 ? 2 : 1);
    pen.fillStyle = ink.ground;
    pen.beginPath();
    for (let px = ((x + step / 2) % step) - step; px < w; px += step) for (let py = ((y + step / 2) % step) - step; py < h; py += step) pen.rect(Math.round(px), Math.round(py), 2, 2);
    pen.fill();

    const [left, top, right, foot] = [-x / z - 8, -y / z - 8, (w - x) / z + 8, (h - y) / z + 8];
    const square = Math.max(2, Math.round(SQUARE * z));
    const port = Math.max(3, Math.round(PORT * z));
    const at = ([px, py]: Point): [number, number] => [Math.round(px * z + x), Math.round(py * z + y)];
    const dot = ([px, py]: Point, size: number) => { const [sx, sy] = at([px, py]); pen.rect(sx - (size >> 1), sy - (size >> 1), size, size); };
    // What is lit is drawn over the rest.
    for (const lane of this.lit ? this.lanes.toSorted((a, b) => Number(this.lit!.has(a.id)) - Number(this.lit!.has(b.id))) : this.lanes) {
      if (lane.right < left || lane.left > right || lane.foot < top || lane.top > foot) continue;
      const { tone, points, along, long } = lane;
      const isDim = this.lit !== null && !this.lit.has(lane.id);
      pen.strokeStyle = tone === "blue" ? (isDim ? ink.wireDim : ink.wire) : isDim ? ink.badDim : ink.badWire;
      pen.lineWidth = 1;
      pen.setLineDash(tone === "silent" ? [3, 5] : []);
      pen.beginPath();
      for (const [i, point] of points.entries()) { const [sx, sy] = at(point); pen[i ? "lineTo" : "moveTo"](sx + 0.5, sy + 0.5); }
      pen.stroke();
      if (tone !== "silent") {
        // Seen from far the squares keep their distance on the screen.
        const gap = lane.gap * Math.max(1, Math.ceil(5 / (lane.gap * z)));
        pen.fillStyle = tone === "bad" ? (isDim ? ink.badDim : ink.bad) : isDim ? ink.blueDim : ink.blue;
        pen.beginPath();
        let leg = 1;
        for (let far = ((now / 1000) * PACE + (GATHERS(lane) ? lane.late : 0)) % gap; far < long; far += gap) {
          while (along[leg]! < far) leg++;
          const [[ax, ay], [bx, by]] = [points[leg - 1]!, points[leg]!];
          const more = far - along[leg - 1]!;
          const here: Point = [ax + Math.sign(bx - ax) * more, ay + Math.sign(by - ay) * more];
          if (here[0] > left && here[0] < right && here[1] > top && here[1] < foot) dot(here, square);
        }
        pen.fill();
      }
      pen.fillStyle = tone === "blue" ? (isDim ? ink.wireDim : ink.port) : isDim ? ink.badDim : ink.bad;
      pen.beginPath();
      dot(points[0]!, port);
      dot(points.at(-1)!, port);
      pen.fill();
    }
    pen.fillStyle = this.lit ? ink.wireDim : ink.port;
    pen.beginPath();
    for (const point of this.joins) dot(point, port);
    pen.fill();
  }
}
