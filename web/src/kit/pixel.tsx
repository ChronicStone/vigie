import type { CSSProperties } from "react";

/** One drawing per kind of thing, on a grid of nine squares. Rows are read left to right, as bits. */
const DRAWN = {
  service: "111111111 1.......1 1.11.11.1 1.......1 111111111 1.......1 1.11.11.1 1.......1 111111111",
  worker: "...111... .1.111.1. ..11111.. 111...111 111...111 111...111 ..11111.. .1.111.1. ...111...",
  release: "....1.... ...111... ..11.11.. .11...11. ....1.... ....1.... ....1.... ......... .1111111.",
  queue: "1111..... 1111..... ......... 1111.1111 1111.1111 ......... 1111.1111 1111.1111 .........",
  run: "111...... 111...... 111...... .1....... .1..11111 .1..1...1 .1111...1 ....1...1 ....11111",
  database: "..11111.. .1.....1. 1.......1 111...111 1..111..1 1.......1 111...111 1..111..1 .1111111.",
  cache: ".....11.. ....11... ...11.... ..11..... .1111111. .....11.. ....11... ...11.... ..11.....",
  module: "1111.1111 1..1.1..1 1..1.1..1 1111.1111 ......... 1111.1111 1..1.1..1 1..1.1..1 1111.1111",
  class: "..11.11.. .1.....1. .1.....1. .1.....1. 1.......1 .1.....1. .1.....1. .1.....1. ..11.11..",
  browser: "111111111 1.1.1...1 111111111 1.......1 1.......1 1.......1 1.......1 1.......1 111111111",
  provider: "....11111 ......111 .....1111 1111.1.11 1...1...1 1..1..... 1......1. 1......1. 11111111.",
  person: "...111... ..11111.. ..11111.. ...111... ......... .1111111. 111111111 111111111 111111111",
  clock: "..11111.. .1.....1. 1...1...1 1...1...1 1...111.1 1.......1 1.......1 .1.....1. ..11111..",
  alert: "....1.... ...111... ...1.1... ..11.11.. ..11.11.. .1111111. .111.111. 111111111 111111111",
  message: "111111111 1.......1 1.11111.1 1.......1 1.111...1 1.......1 111111111 ..11..... ..1......",
  file: "111111... 1....11.. 1....111. 1.......1 1.11111.1 1.......1 1.11111.1 1.......1 111111111",
  issue: "..11111.. .1.....1. 1.1...1.1 1..1.1..1 1...1...1 1..1.1..1 1.1...1.1 .1.....1. ..11111..",
  home: "....1.... ...111... ..11.11.. .11...11. 111...111 .1.....1. .1..1..1. .1..1..1. .1111111.",
  bell: "....1.... ..11111.. .1.....1. .1.....1. .1.....1. .1.....1. 111111111 ......... ...111...",
  logs: "1.1111111 ......... 1.11111.. ......... 1.1111111 ......... 1.111.... ......... 1.111111.",
  traces: "11111.... 11111.... ......... ..11111.. ..11111.. ......... ....11111 ....11111 .........",
  chart: "1........ 1......1. 1.....1.. 1..1.1... 1.1.1.... 1........ 1........ 1........ 111111111",
  boards: "111111111 1...1...1 1...1...1 1...11111 1...1...1 11111...1 1...1...1 1...1...1 111111111",
  steps: "111...... 1.1...... 111111... .....1... ...111... ...1.1... ...111111 ......1.1 ......111",
  settings: "..111.... 111.11111 ..111.... ......... ......... .....111. 111111.11 .....111. .........",
  key: "..111.... .1...1... .1...1... .1...1... ..111.... ...1..... ...111... ...1..... ...111...",
  agent: "....1.... .1111111. .1.....1. .1.1.1.1. 11.....11 .1.111.1. .1.....1. .1111111. .1.....1.",
  lock: "...111... ..1...1.. ..1...1.. .1111111. .1111111. .111.111. .111.111. .1111111. .........",
  mail: "111111111 1.......1 11.....11 1.1...1.1 1..1.1..1 1...1...1 1.......1 1.......1 111111111",
  find: "..1111... .1....1.. 1......1. 1......1. 1......1. .1....1.. ..11111.. ......11. .......11",
  country: "..11111.. .1.1.1.1. 1..1.1..1 111111111 1..1.1..1 111111111 1..1.1..1 .1.1.1.1. ..11111..",
  device: ".1111111. .1.....1. .1.....1. .1.....1. .1.....1. .1.....1. .1.....1. .1..1..1. .1111111.",
  people: "......... .11...11. .11...11. ......... 1111.1111 1111.1111 1111.1111 ......... .........",
  roles: "...111... ...1.1... ...111... ....1.... .1111111. .1.....1. 111...111 1.1...1.1 111...111",
  hidden: "......... ..11111.. .1.....1. 1..111..1 1..111..1 1..111..1 .1.....1. ..11111.. .........",
  branch: "111...... 1.1..1... 111.1111. .1...1.1. .1.....1. .1.....1. 111...111 1.1...1.1 111...111",
  antenna: "1.1...1.1 1.1.1.1.1 1.1.1.1.1 1.1...1.1 ....1.... ....1.... ...111... ...111... ..11111..",
  back: "....1.... ...11.... ..11..... .11...... 111111111 .11...... ..11..... ...11.... ....1....",
} as const satisfies Record<string, string>;

export type Kind = keyof typeof DRAWN;

const path = (squares: string) => squares.split(" ").flatMap((row, y) => [...row].map((square, x) => (square === "1" ? `M${x} ${y}h1v1h-1z` : ""))).join("");
const PATHS = Object.fromEntries(Object.entries(DRAWN).map(([kind, squares]) => [kind, path(squares)])) as Record<Kind, string>;

const CALM = new Set<Kind>(["person", "browser", "clock", "file", "settings", "lock", "country", "device"]);
/** Sets --c, the colour that the icon and the curve of one thing share: blue, or the red when it is wrong. With its shades: --dim, --soft under a curve, --dots in it. In a header every icon is blue. */
export const tinted = (bad = false) => { const hue = bad ? "bad" : "blue"; return { "--c": `var(--k-${hue})`, "--dim": `var(--k-${hue}-dim)`, "--soft": `var(--k-${hue}-soft)`, "--dots": `var(--k-${hue}-dots)` } as CSSProperties; };
const inkOf = (kind: Kind | undefined, bad: boolean) => (bad ? "var(--k-bad)" : kind && CALM.has(kind) ? "var(--k-faint)" : "var(--k-blue)");

/** What a thing is, at a glance. Drawn with soft edges: asked for crisp ones, Safari fills every pixel a square touches and the drawing closes up. The shape says the kind, never a hue. Always beside a name. */
export function PixelIcon({ kind, size = 14.4, plain = false, head = false, bad = false }: { kind: Kind; /** 14.4 in a header, 18 for the one thing of a page, 12.6 in a row, 10.8 in a feed. */ size?: number; /** In the colour of the words around it. */ plain?: boolean; /** In a header. */ head?: boolean; bad?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 9 9" aria-hidden="true" style={{ flex: "none", color: plain ? undefined : head && !bad ? "var(--k-blue)" : inkOf(kind, bad) }}>
      <path fill="currentColor" d={PATHS[kind]} />
    </svg>
  );
}

/** Squares apart from each other, as on a board. `at`: where the first one stands. */
const board = (squares: readonly (readonly [number, number])[]) => squares.map(([x, y]) => `M${x} ${y}h.8v.8h-.8z`).join("");
const [WIDE, HIGH] = [41, 17];
/** The board around a drawing: strong in the middle, gone at the edges, and never twice the same square beside it. The same for every kind. */
const BOARD = (() => {
  const steps: [number, number][][] = [[], [], [], [], [], []];
  for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE; x++) {
    const far = Math.cbrt(Math.abs(x / (WIDE - 1) * 2 - 1) ** 3 + Math.abs(y / (HIGH - 1) * 2 - 1) ** 3);
    const chance = (((x * 73_856_093) ^ (y * 19_349_663)) >>> 0) % 7 / 7;
    const strength = Math.round(Math.max(0, 1 - far * 0.86) * (0.45 + 0.85 * chance) * 6);
    if (strength > 0) steps[Math.min(strength, 6) - 1]!.push([x, y]);
  }
  return steps.map(board);
})();
const LEFT = (WIDE - 9) / 2, TOP = (HIGH - 9) / 2;

/** A thing drawn large, for a page that has none of it yet: its nine squares lit on a board. Once a page, over its one sentence. */
export function PixelBoard({ kind, bad = false }: { kind: Kind; bad?: boolean }) {
  const lit = DRAWN[kind].split(" ").flatMap((row, y) => [...row].flatMap((square, x) => (square === "1" ? [[LEFT + x, TOP + y] as const] : [])));
  return (
    <svg data-board="" viewBox={`-.1 -.1 ${WIDE} ${HIGH}`} width={WIDE * 10} height={HIGH * 10} aria-hidden="true">
      {BOARD.map((d, step) => <path key={step} d={d} opacity={(step + 1) / 6} />)}
      <path data-lit="" d={board(lit)} style={{ color: bad ? "var(--k-bad)" : "var(--k-blue)" }} />
    </svg>
  );
}

const small = { "aria-hidden": true, fill: "currentColor", style: { flex: "none" } } as const;
/** It opens a list. */
export const PixelCaret = () => <svg {...small} width="8" height="5" viewBox="0 0 8 5"><path d="M0 0h2v1H0zM6 0h2v1H6zM1 1h2v1H1zM5 1h2v1H5zM2 2h4v1H2zM3 3h2v1H3z" /></svg>;
/** It opens the thing itself. */
export const PixelArrow = () => <svg {...small} width="6" height="10" viewBox="0 0 5 8"><path d="M0 0h1v1h1v1h1v1h1v2H3v1H2v1H1v1H0V6h1V5h1V3H1V2H0z" /></svg>;
export const PixelMore = () => <svg {...small} width="14" height="3" viewBox="0 0 14 3"><path d="M0 0h3v3H0zM5.5 0h3v3h-3zM11 0h3v3h-3z" /></svg>;
export const PixelCross = ({ size = 13.5 }: { size?: number }) => <svg {...small} width={size} height={size} viewBox="0 0 9 9"><path d="M0 0h1v1h1v1h1v1h1v1h1V3h1V2h1V1h1V0h1v1H8v1H7v1H6v1H5v1h1v1h1v1h1v1h1v1H8V8H7V7H6V6H5V5H4v1H3v1H2v1H1v1H0V8h1V7h1V6h1V5h1V4H3V3H2V2H1V1H0z" /></svg>;
