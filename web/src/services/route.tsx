import type { RoutePage, RouteRow } from "@server/api/routes.ts";
import type { ReactNode } from "react";
import { count, figure, often, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Block, Code, Hole, Ident, isForeign, sqlLines, Stack, Tag } from "../kit/index.ts";
import { Go } from "@web/lib/go.tsx";

export const routeTo = "/services/routes/one";
export const nameOf = ({ method, route }: { method: string; route: string }) => `${method} ${route}`;
export const routeOf = ({ method, route }: { method: string; route: string }) => ({ is: "route", method, route }) as const;

/** "64 failed", "44 queries", "2.1x slower": what is wrong with it, in two or three words. */
export function faultSaid(fault: RouteRow["fault"]) {
  if (!fault) return null;
  return fault.kind === "failing" ? `${count(fault.n)} failed` : fault.kind === "queries" ? times(fault.n, "query") : `${figure(fault.times, "x")} slower`;
}
/** Slow is a word, never a colour. */
export const isWrong = (fault: RouteRow["fault"]) => fault !== null && fault.kind !== "slower";
export const Fault = ({ fault }: { fault: RouteRow["fault"] }) => (fault ? <Tag tone={isWrong(fault) ? "bad" : "quiet"}>{faultSaid(fault)}</Tag> : null);

/** When it began, if a release did it. */
export function sinceOf(route: RoutePage) {
  const { change, fault } = route;
  if (!change || !fault) return null;
  const did = { failing: change.failing, queries: change.queries, slower: change.slower }[fault.kind];
  return did ? change : null;
}

/** Where the fault is written, in as many lines as a rail has room for, and the code around it: what a wait draws. */
export type Story = { culprit: { of: "issue" | "database"; lines: number } | null; source: number };
export const STORY: Story = { culprit: null, source: 0 };
export function storyOf(route: RoutePage): Story {
  const said = culpritOf(route);
  return { culprit: said && { of: said.of.is === "issue" ? "issue" : "database", lines: said.lines }, source: said?.source ? linesOf(said.source, false) : 0 };
}

/** The error by its name, which its title says in words, and the first calls of the app that led to it. */
const FRAMES = 3;
function broughtBy(stack: string) {
  const [error = "", ...calls] = stack.split("\n");
  const own = calls.filter((line) => /^\s*at /.test(line) && !isForeign(line));
  return [error.replace(/^([\w$.]+): .*$/, "$1"), ...(own.length ? own : calls).slice(0, FRAMES)];
}
/** So many letters stand on one line of a rail: a longer frame has its file under it. */
const WIDE = 44;
const drawnOf = (line: string) => line.trim().replace(/^at (.*?) ?\(?(?:[^\s(]*\/)?([^\s/:]+:\d+)(?::\d+)?\)?$/, "$1 $2");
const linesIn = (stack: readonly string[]) => stack.reduce((sum, line) => sum + (drawnOf(line).length > WIDE ? 2 : 1), 0);
/** The issue behind what fails, or the query that is asked again and again. */
function culpritOf({ fault, issue, repeated }: RoutePage) {
  if (issue && fault?.kind !== "queries") {
    const stack = issue.stack ? broughtBy(issue.stack) : [];
    return { of: { is: "issue", id: issue.fp }, title: issue.title, isBad: fault?.kind === "failing", times: issue.events, lines: linesIn(stack), drawn: stack.length > 0 && <Stack>{stack.join("\n")}</Stack>, source: issue.source } as const;
  }
  if (!repeated || fault?.kind !== "queries") return null;
  const { place, source, statement } = repeated;
  const sql = sqlLines(statement).split("\n").slice(0, SQL);
  return { of: { is: "query", hash: repeated.hash }, title: place ? place.name || <Ident>{`${place.path}:${place.line}`}</Ident> : "The query", isBad: true, times: repeated.times, lines: sql.length, drawn: <Code lang="sql">{sql.join("\n")}</Code>, source } as const;
}
const SQL = 6;
export function Culprit({ route, story: { culprit } }: { route: RoutePage | undefined; story: Story }): ReactNode {
  if (!route) return culprit && <Block kind={culprit.of} title={<Hole w={168} />} actions={<Hole w={24} />}>{culprit.lines > 0 && <Code lang="ts" waiting={culprit.lines} />}</Block>;
  const said = culpritOf(route);
  // The button is in the header of the page.
  return said && <Block kind={said.of.is === "issue" ? "issue" : "database"} tone={said.isBad ? "bad" : undefined} title={said.title} link={<Go {...toOf(said.of)} />} actions={<Amount bad={said.isBad}>{said.of.is === "issue" ? count(said.times) : often(said.times)}</Amount>}>{said.drawn}</Block>;
}
/** The lines of the app where it is written, when Vigie has them. */
export function WrittenAt({ route, story }: { route: RoutePage | undefined; story: Story }): ReactNode {
  if (!route) return story.source > 0 && <Block kind="service" title="In the code"><Code lang="ts" waiting={story.source} /></Block>;
  const source = culpritOf(route)?.source;
  return source && <Block kind="service" title="In the code"><Lines source={source} short={false} /></Block>;
}

type Written = { line: number; lines: { n: number; text: string }[] };
const sourceOf = (source: Written, short: boolean): Written => ({ line: source.line, lines: source.lines.filter(({ n }) => Math.abs(n - source.line) <= (short ? 3 : 5)) });
const Source = ({ line, lines }: Written) => <Code lang="ts" from={lines[0]?.n} hit={line}>{lines.map(({ text }) => text).join("\n")}</Code>;
export const linesOf = (source: Written, short: boolean) => sourceOf(source, short).lines.length;
/** The lines around the one that matters. `short`: in a rail. */
export const Lines = ({ source, short }: { source: Written; short: boolean }) => <Source {...sourceOf(source, short)} />;
