import { KINDS, path } from "./pixel.tsx";

/** What is done, on the nine squares of what things are. */
const DEEDS = {
  close: path("1.......1 .1.....1. ..1...1.. ...1.1... ....1.... ...1.1... ..1...1.. .1.....1. 1.......1"),
  check: path("......... ......... .......11 ......11. .....11.. 11..11... .1111.... ..11..... ........."),
  plus: path("....1.... ....1.... ....1.... ....1.... 111111111 ....1.... ....1.... ....1.... ....1...."),
  minus: path("......... ......... ......... ......... 111111111 ......... ......... ......... ........."),
  more: "M0 3.5h2v2H0zM3.5 3.5h2v2h-2zM7 3.5h2v2H7z",
  menu: path("......... 111111111 ......... ......... 111111111 ......... ......... 111111111 ........."),
  copy: path("111111... 1....1... 1..111111 1..1....1 1..1....1 1111....1 ...1....1 ...1....1 ...111111"),
  retry: path("..1111..1 .1....1.1 1......11 1....1111 1........ 1.......1 1.......1 .1.....1. ..11111.."),
  undo: path("..1...... .11...... 1111111.. .11....1. ..1.....1 ........1 ........1 .......1. ...1111.."),
  zoom: path("111...111 1.......1 1.......1 ......... ......... ......... 1.......1 1.......1 111...111"),
  filter: path("......... 111111111 ......... ......... ..11111.. ......... ......... ....1.... ........."),
  arrowUp: path("......... ......... ....1.... ...111... ..11.11.. .11...11. 11.....11 ......... ........."),
  arrowDown: path("......... ......... 11.....11 .11...11. ..11.11.. ...111... ....1.... ......... ........."),
  updown: path("....1.... ...1.1... ..1...1.. ......... ......... ......... ..1...1.. ...1.1... ....1...."),
  stepped: path("...111... ...1.1... 1111.1..1 1....1..1 1....1..1 .....1111 ......... ......... 111111111"),
  bars: path("...11.... ...11.... ...11.11. ...11.11. ...11.11. 11.11.11. 11.11.11. 11.11.11. 11.11.11."),
  table: path("111111111 1..1....1 1..1....1 111111111 1..1....1 1..1....1 111111111 1..1....1 111111111"),
  drag: path("...1.1... ......... ...1.1... ......... ...1.1... ......... ...1.1... ......... ...1.1..."),
  open: KINDS.provider,
  search: KINDS.find,
};

export type IconName = keyof typeof DEEDS | keyof typeof KINDS | "chevron";
const PATHS: Record<Exclude<IconName, "chevron">, string> = { ...KINDS, ...DEEDS };

/** Always beside a word, or inside a control that has a label: an icon alone says nothing to a screen reader. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  // It opens a list: a line, or it would weigh as much as the word before it.
  if (name === "chevron") return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25} aria-hidden="true" style={{ flex: "none" }}><path d="M4.5 6.5 8 10l3.5-3.5" /></svg>;
  // A square is a whole number of dots on a fine screen, and so is where the first one stands.
  const square = size < 14 ? 1 : 1.5;
  const start = -Math.floor(size - 9 * square) / 2 / square;
  return (
    <svg width={size} height={size} viewBox={`${start} ${start} ${size / square} ${size / square}`} fill="currentColor" aria-hidden="true" style={{ flex: "none" }}>
      <path d={PATHS[name]} />
    </svg>
  );
}
