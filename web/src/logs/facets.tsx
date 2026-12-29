import { useState } from "react";
import type { Blank, Facet, LogFacets } from "@server/api/log-page.ts";
import { count } from "@web/lib/say.ts";
import { labelOf, valueSaid } from "./words.ts";
import { asField, Level, Narrow, Ticks, usePlan, type Tick } from "../kit/index.ts";

/** What stands in a blank of the open shape, by the word before it: "attempt" 1, 2, 3. How long it took is drawn elsewhere. */
interface Behind { pattern: string; blanks: readonly Blank[]; on: readonly string[]; onPress: (value: string) => void }
function listsOf({ pattern, blanks }: Behind) {
  const before = pattern.split(/<\w+>|\{\w+\}/);
  return blanks.flatMap(({ word, different, values, range }, i) => {
    if (range || different < 2 || ["ms", "s"].includes(word)) return [];
    const [said = "", name] = /([\p{L}]+)\W*$/u.exec(before[i] ?? "") ?? [];
    const title = ["n", "any"].includes(word) ? (name ?? "Value") : word;
    // Looked for with the word before it: a "2" alone is in many a line.
    return [{ key: i, title: title.charAt(0).toUpperCase() + title.slice(1), rows: values.slice(0, FEW).map(({ value, lines }): Tick => ({ id: `${said}${value}`.trim(), name: value.replace(/[,;.:]+$/, ""), figure: many(lines) })) }];
  });
}
const FEW = 6;
const many = (lines: number) => count(lines, "short");

/** The lists there can be, each with the word that the search has for it. */
const LISTS = [["service", "Service", "services"], ["version", "Release", "releases"], ["route", "Route", "routes"]] as const;
export const LEVELS = ["error", "warn", "info", "debug"] as const;
/** What is ticked, by the word of the search. */
type Ticked = Readonly<Record<"kind" | "level" | "service" | "version" | "route", readonly string[]>>;
type EventKind = { value: string; label: string; lines: number };
/** What sets the events of one kind apart: the engine, the edge. Named before their values come. */
export type Parting = { field: string; values?: readonly Facet[] };

/** What the lines can be narrowed to, and how many each would leave. */
export function Facets({ of, kinds, partings, behind, on, isOn, onPress }: { of: LogFacets | undefined; kinds: readonly EventKind[] | undefined; /** Left out: while their names are not known, what is under them waits too. */ partings: readonly Parting[] | undefined; behind?: Behind; on: Ticked; isOn: (field: string, value: string) => boolean; onPress: (field: string, value: string) => void }) {
  const has = usePlan("log lists", of && kinds && { events: Math.min(kinds.length, FEW + 1), services: of.services.length > 0, releases: of.releases.length > 0, routes: of.routes.length > 0 }, { events: FEW + 1, services: true, releases: true, routes: true });
  return (
    <Narrow label="Show only">
      {behind && listsOf(behind).map(({ key, title, rows }) => <Ticks key={key} title={title} rows={rows} on={behind.on} onPress={behind.onPress} />)}
      {kinds ? <Kinds rows={kinds} on={on.kind} onPress={(value) => onPress("kind", value)} /> : has.events > 0 && <Ticks title="Event" waiting={has.events} />}
      {of ? <Ticks title="Level" rows={levelsOf(of.levels, on.level)} on={on.level} onPress={(value) => onPress("level", value)} /> : <Ticks title="Level" on={on.level} waiting={3} />}
      {partings?.map(({ field, values }) => values ? <Ticks key={field} title={labelOf(field)} rows={values.map(({ value, lines }) => ({ id: value, name: valueSaid(field, value), as: asField(field), figure: many(lines) }))} on={values.filter(({ value }) => isOn(field, value)).map(({ value }) => value)} onPress={(value) => onPress(field, value)} /> : <Ticks key={field} title={labelOf(field)} waiting />)}
      {partings && LISTS.map(([field, title, list]) => of ? <Ticks key={field} title={title} rows={withTicked(of[list], on[field]).map(({ value, lines }) => ({ id: value, name: value, as: field === "version" ? "release" : undefined, figure: many(lines) }))} on={on[field]} onPress={(value) => onPress(field, value)} /> : has[list] && <Ticks key={field} title={title} on={on[field]} waiting />)}
    </Narrow>
  );
}

/** The four levels keep their places, debug once there is some. A level of another kind comes after them. */
function levelsOf(found: readonly Facet[], ticked: readonly string[]): Tick[] {
  const others = found.map(({ value }) => value).filter((value) => !(LEVELS as readonly string[]).includes(value));
  return [...LEVELS, ...others].map((value) => found.find((one) => one.value === value) ?? { value, lines: 0 })
    .filter(({ value, lines }) => lines || ticked.includes(value) || value !== "debug")
    .map(({ value, lines }) => ({ id: value, name: <Level>{value}</Level>, figure: many(lines), bad: value === "error" && lines > 0 }));
}
/** One that is ticked stays in the list when it has no line left: it must still come off. */
const withTicked = (rows: readonly Facet[], ticked: readonly string[]) => [...rows, ...ticked.filter((value) => !rows.some((row) => row.value === value)).map((value) => ({ value, lines: 0 }))];

/** An app may name fifty kinds: the frequent ones, then the others when they are asked for. */
function Kinds({ rows, on, onPress }: { rows: readonly EventKind[]; on: readonly string[]; onPress: (value: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || rows.length <= FEW + 1 ? rows : rows.filter(({ value }, i) => i < FEW || on.includes(value));
  return <Ticks title="Event" on={on} rows={shown.map(({ value, label, lines }) => ({ id: value, name: label, figure: many(lines) }))} onPress={onPress} more={rows.length - shown.length} onMore={() => setAll(true)} />;
}
