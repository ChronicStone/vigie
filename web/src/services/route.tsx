import type { RoutePage, RouteRow } from "@server/api/routes.ts";
import type { ReactNode } from "react";
import { at, count, figure, length, often, share, times } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { Block, ButtonLink, Code, Hole, Ident, Measure, Read, sqlLines, Stack, StepArea, Tag } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { CallSteps } from "./call.tsx";

export const routeTo = "/services/routes/one";
export const nameOf = ({ method, route }: { method: string; route: string }) => `${method} ${route}`;
export const routeOf = ({ method, route }: { method: string; route: string }) => ({ is: "route", method, route }) satisfies Subject;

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

/** Which blocks tell its story, and how long each one is: what a wait draws. */
export type Story = { steps: boolean; code: { of: "issue" | "database"; lines: number } | null };
export const STORY: Story = { steps: true, code: null };
export function storyOf(route: RoutePage, short = false): Story {
  const { call } = route;
  const said = culpritOf(route, short);
  return { steps: Boolean(call), code: said && { of: said.kind, lines: said.lines } };
}

const Open = ({ of, children }: { of: Subject; children: string }) => { const { to, search } = toOf(of); return <ButtonLink render={<Go to={to} search={search} />}>{children}</ButtonLink>; };

/** The figure that matters for this route now. */
export function Opening({ route }: { route: RoutePage | undefined }) {
  if (!route) return <><Measure /><StepArea waiting /></>;
  const { fault, change, previous } = route;
  const began = sinceOf(route);
  const since = began ? ` since ${at(began.at)}` : "";
  if (fault?.kind === "failing") {
    const part = began ? began.after.failed / began.after.calls : route.failed / route.calls;
    return <><Measure value={share(part)} label={`fail${since}`} aside={route.hit > 0 && times(route.hit, "customer")} /><StepArea values={route.series.failed.slice(0, -1)} /></>;
  }
  if (fault?.kind === "queries") return <><Measure value={count(fault.n)} label={`queries a request${since}`} aside={began && `was ${count(began.before.queries)}`} /><StepArea values={route.series.queries} /></>;
  const before = change?.slower ? change.before.p95 : previous?.p95;
  return <><Measure value={length(change?.slower ? change.after.p95 : route.p95)} label={`p95${since}`} aside={before !== undefined && `was ${length(before)}`} /><StepArea values={route.series.p95} /></>;
}

export function OneCall({ route, story }: { route: RoutePage | undefined; story: Story }) {
  if (!route) return story.steps && <Block kind="traces" title="One request"><CallSteps call={undefined} /></Block>;
  const { call, repeated, fault } = route;
  if (!call) return null;
  return (
    <Block kind="traces" title="One request" meta={call.status >= 400 ? <Read as="status">{String(call.status)}</Read> : undefined} actions={<Open of={{ is: "trace", id: call.trace }}>Open trace</Open>}>
      <CallSteps call={call} hot={(step) => fault?.kind === "queries" && step.id === repeated?.id} />
    </Block>
  );
}

/** Where the fault is written: the line that failed, or the one that asks again and again. */
function culpritOf({ fault, issue, repeated }: RoutePage, short: boolean) {
  if (issue && fault?.kind !== "queries") {
    const code = issue.source ? sourceOf(issue.source, short) : null;
    const stack = issue.stack.split("\n").slice(0, short ? 4 : 8);
    return { kind: "issue", title: issue.title, tag: undefined, of: { is: "issue", id: issue.fp }, opens: "Open issue", lines: code ? code.lines.length : issue.stack ? stack.length : 0, drawn: code ? <Source {...code} /> : issue.stack && <Stack>{stack.join("\n")}</Stack> } as const;
  }
  if (!repeated) return null;
  const { place, source, statement } = repeated;
  const code = source && sourceOf(source, short);
  const sql = sqlLines(statement);
  return { kind: "database", title: place ? place.name || <Ident>{`${place.path}:${place.line}`}</Ident> : "The query", tag: <Tag>{often(repeated.times)}</Tag>, of: { is: "query", hash: repeated.hash }, opens: "Open query", lines: code ? code.lines.length : sql.split("\n").length, drawn: code ? <Source {...code} /> : <Code lang="sql">{sql}</Code> } as const;
}
export function Culprit({ route, story, short = false }: { route: RoutePage | undefined; story: Story; short?: boolean }): ReactNode {
  if (!route) return story.code && <Block kind={story.code.of} title={<Hole w={168} />}>{story.code.lines > 0 && <Code lang="ts" waiting={story.code.lines} />}</Block>;
  const said = culpritOf(route, short);
  // On its own page the button is in the header.
  return said && <Block kind={said.kind} title={said.title} tag={said.tag} link={short ? undefined : <Go {...toOf(said.of)} />} actions={short && <Open of={said.of}>{said.opens}</Open>}>{said.drawn}</Block>;
}

type Written = { line: number; lines: { n: number; text: string }[] };
const sourceOf = (source: Written, short: boolean): Written => ({ line: source.line, lines: source.lines.filter(({ n }) => Math.abs(n - source.line) <= (short ? 3 : 5)) });
const Source = ({ line, lines }: Written) => <Code lang="ts" from={lines[0]?.n} hit={line}>{lines.map(({ text }) => text).join("\n")}</Code>;
export const linesOf = (source: Written, short: boolean) => sourceOf(source, short).lines.length;
/** The lines around the one that matters. `short`: in a rail. */
export const Lines = ({ source, short }: { source: Written; short: boolean }) => <Source {...sourceOf(source, short)} />;
