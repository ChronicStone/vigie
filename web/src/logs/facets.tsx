import { useState } from "react";
import type { Blank, Facet, LogFacets } from "@server/api/log-page.ts";
import { count } from "@web/lib/say.ts";
import { Level, Narrow, Ticks, usePlan, type Tick } from "../kit/index.ts";

/** What stands in a blank of the open shape, by the word before it: "attempt" 1, 2, 3. How long it took is drawn elsewhere. */
export interface Behind { pattern: string; blanks: readonly Blank[]; on: readonly string[]; onPress: (value: string) => void }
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
export type Ticked = Readonly<Record<"level" | "service" | "version" | "route", readonly string[]>>;
export type EventKind = { value: string; label: string; lines: number };

/** What the lines can be narrowed to, and how many each would leave. */
export function Facets({ of, kinds, behind, on, onPress, onKind }: { of: LogFacets | undefined; /** Those that have a table of their own. */ kinds: readonly EventKind[] | undefined; behind?: Behind; on: Ticked; onPress: (field: string, value: string) => void; onKind: (kind: string) => void }) {
  const has = usePlan("log lists", of && kinds && { events: kinds.length > 0, services: of.services.length > 0, releases: of.releases.length > 0, routes: of.routes.length > 0 }, { events: true, services: true, releases: true, routes: true });
  return (
    <Narrow label="Show only">
      {behind && listsOf(behind).map(({ key, title, rows }) => <Ticks key={key} title={title} rows={rows} on={behind.on} onPress={behind.onPress} />)}
      {kinds ? <Kinds rows={kinds} onPress={onKind} /> : has.events && <Ticks title="Event" waiting />}
      {of ? <Ticks title="Level" rows={levelsOf(of.levels, on.level)} on={on.level} onPress={(value) => onPress("level", value)} /> : <Ticks title="Level" on={on.level} waiting={3} />}
      {LISTS.map(([field, title, list]) => of ? <Ticks key={field} title={title} rows={withTicked(of[list], on[field]).map(({ value, lines }) => ({ id: value, name: value, as: field === "version" ? "release" : undefined, figure: many(lines) }))} on={on[field]} onPress={(value) => onPress(field, value)} /> : has[list] && <Ticks key={field} title={title} on={on[field]} waiting />)}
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
function Kinds({ rows, onPress }: { rows: readonly EventKind[]; onPress: (value: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || rows.length <= FEW + 1 ? rows : rows.slice(0, FEW);
  return <Ticks title="Event" rows={shown.map(({ value, label, lines }) => ({ id: value, name: label, figure: many(lines) }))} onPress={onPress} more={rows.length - shown.length} onMore={() => setAll(true)} />;
}
