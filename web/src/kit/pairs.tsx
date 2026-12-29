import { type ReactNode, useEffect, useRef } from "react";
import { Go } from "../lib/go.tsx";
import { type Subject, toOf } from "../lib/subject.ts";
import { Hole, keepTime, lastTime } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import { statusInk } from "./names.ts";
import css from "./pairs.module.css";
import { useOneStop } from "./stop.ts";

/** The height of a fact on one line, with the line under it. */
const ONE_LINE = 37;
type Fact = readonly [name: string, value: ReactNode, /** Its page: the value opens it. */ to?: Subject];
/** What stands beside these is what was answered: `400` alone is a status there. */
const ANSWERS = /^(?:answer|answered|status|it says)$/i;
/**
 * Facts in ruled rows: the name at the left, the value at the right edge. One that has no room there goes under its name, whole. `waiting`: the names of the facts to come.
 * `onPress`: a fact is pressed, to keep only what has it: one stop for Tab, then the arrows or j and k. A value that has a page still opens it.
 */
export function Pairs({ rows, waiting, onPress, of = "" }: ({ rows: readonly (Fact | null | false | undefined)[]; waiting?: undefined } | { waiting: readonly string[]; rows?: undefined }) & { onPress?: (name: string) => void; /** Which one it is, where a page has several of the same facts. */ of?: string }) {
  const list = useRef<HTMLUListElement & HTMLDListElement>(null);
  const keys = useOneStop(list);
  // The same facts on another page, or in its rail, are as high as what they say there.
  const known = `pairs ${of} ${typeof location === "undefined" ? "" : location.pathname.split("/", 3).join("/")} ${(waiting ?? rows!.map((row) => row && row[0]).filter(Boolean)).join()}`;
  // A value on several lines: the next wait keeps its height. The others are as high as a line, and nothing is written down for them.
  useEffect(() => {
    if (waiting) return;
    const keep = () => {
      const tall = [...(list.current?.children ?? [])].map((one) => (one as HTMLElement).offsetHeight);
      if (tall.some((height) => height > ONE_LINE) || lastTime(known)) keepTime(known, tall);
    };
    keep();
    // Its letters may still be those of the system, which are not as high.
    if (document.fonts.status === "loading") void document.fonts.ready.then(keep);
  });
  const last = waiting && lastTime<number[]>(known);
  const heightOf = (i: number) => (last ? { height: last[i] } : undefined);
  const facts = waiting?.map((name, i): Fact => [name, <span key={name} data-wait=""><Hole w={112 - ((i * 37) % 64)} /></span>]) ?? rows!.filter((row) => row !== null && row !== false && row !== undefined);
  const read = (value: ReactNode, name = "") => (typeof value === "string" ? <Read wraps as={ANSWERS.test(name) && statusInk(value) ? "status" : undefined}>{value}</Read> : value);
  const called = (name: string) => <Read wraps="field">{name}</Read>;
  const valueOf = ([name, value, to]: Fact) => (to ? <Go {...toOf(to)} className={css.open}>{read(value, name)}</Go> : read(value, name));
  // What waits and what came are two things: one alone that grows from the edge would be seen to slide.
  const which = waiting ? "waits" : "said";
  if (!onPress) return <dl ref={list} data-piece="pairs" className={css.pairs} aria-busy={waiting ? true : undefined}>{facts.map((fact, i) => <div key={fact[0]} style={heightOf(i)}><dt>{called(fact[0])}</dt><dd key={which}>{valueOf(fact)}</dd></div>)}</dl>;
  return (
    <ul ref={list} data-piece="pairs" className={css.pairs} aria-busy={waiting ? true : undefined} {...keys}>
      {facts.map((fact, i) => {
        const [name, , to] = fact;
        return <li key={name} style={heightOf(i)}><button type="button" data-press={waiting ? undefined : ""} disabled={waiting !== undefined} onClick={() => onPress(name)}><span>{called(name)}</span>{!to && <b key={which}>{valueOf(fact)}</b>}</button>{to && <b key={which}>{valueOf(fact)}</b>}</li>;
      })}
    </ul>
  );
}
