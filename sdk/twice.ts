/**
 * A logger may print a line and give it to `vigie.drain` too. It is one line: what was printed says what it holds, for that is
 * what the app lets out, and what was given says whose it is, for it was given where it was said. Which came first does not
 * matter. They are known by their time, to the millisecond, and by their words.
 */
import { type Kept, type Moment, type Print, printed, takeBack } from "./lines.ts";

type One = { print: Print; when: Moment; kept?: Kept; at: number };
type Given = One & { words: string };
const LATELY = 30_000;
const MOST = 1_000;
/** Before anything was given nobody looks for one, so only the last few are kept. */
const FEW = 50;
const LONGEST = 10_000;
type Place = { given: Map<string, Given[]>; count: number; prints: One[]; isUsed?: boolean };
const place = (): Place => ((globalThis as unknown as Record<symbol, Place>)[Symbol.for("vigie@1.twice")] ??= { given: new Map(), count: 0, prints: [] });

/** Minutes, seconds and milliseconds: the hour is that of a place. */
const keyOf = (time: number) => new Date(time).toISOString().slice(14, 23);
const TIME = /(?<!\d)\d\d:(\d\d:\d\d[.,]\d{3})|\b(1\d{12})\b/;
function keyIn(text: string): string | undefined {
  const [, said, count] = TIME.exec(text) ?? [];
  return said?.replace(",", ".") ?? (count && keyOf(Number(count)));
}
/** JSON has a sign before some of them, and some loggers put a value between quotes. */
const bare = (text: string) => text.replace(/["'`\\]|\\n/g, "");
const has = (text: string, words: string) => bare(text).includes(bare(words));
const isJson = ({ text }: Print) => text.startsWith("{") && text.endsWith("}");

/** What was printed is sent as what was given was said, unless one of the two has left. */
function joined(print: Print, when: Moment, before: Kept | undefined): Kept | undefined {
  return before && !takeBack(before) ? before : printed({ ...print, isOneOf: 1, isOfNow: true }, when);
}

/** What a logger that nobody here knows has printed. */
export function wasPrinted(one: Print, when: Moment): void {
  const { given, prints, isUsed } = place();
  const key = isUsed ? keyIn(one.text) : undefined;
  const those = key === undefined ? undefined : given.get(key);
  const at = those?.findIndex(({ words }: Given) => has(one.text, words)) ?? -1;
  if (at < 0) {
    const kept = printed(one, when);
    if (!kept || one.text.length > LONGEST) return;
    prints.push({ print: { ...one }, when, kept, at: when.at });
    if (prints.length > (isUsed ? MOST : FEW)) prints.splice(0, prints.length / 2);
    return;
  }
  const [found] = those!.splice(at, 1);
  place().count--;
  if (!those!.length) given.delete(key!);
  if (isJson(one)) joined(one, found!.when, found!.kept);
}
/** What the app gave, with the time that its logger has of it. Without one it cannot be told from any other. */
export function wasGiven(print: Print, when: Moment, time?: number, words?: string): void {
  if (time === undefined || !words) return void printed(print, when);
  const mine = place();
  mine.isUsed = true;
  const key = keyOf(time);
  const at = mine.prints.findLastIndex((one) => keyIn(one.print.text) === key && has(one.print.text, words));
  if (at >= 0) {
    const [found] = mine.prints.splice(at, 1);
    if (isJson(found!.print)) joined(found!.print, when, found!.kept);
    else if (!found!.kept || takeBack(found!.kept)) printed(print, when);
    return;
  }
  const one: Given = { print, when, kept: printed(print, when), at: when.at, words };
  mine.given.set(key, [...(mine.given.get(key) ?? []), one]);
  if (++mine.count <= MOST) return;
  for (const [key, those] of mine.given) {
    if (mine.count <= MOST / 2 && when.at - those[0]!.at < LATELY) break;
    mine.given.delete(key);
    mine.count -= those.length;
  }
}
