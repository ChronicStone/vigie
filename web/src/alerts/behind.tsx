import type { IncidentPage } from "@server/api/incidents.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { filled, LIMIT_AT, limitSaid, nowSaid } from "@web/lib/limit.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf, whoIs } from "@web/lib/subject.ts";
import { Block, ButtonLink, type Columns, columnsOf, Empty, type Figure, type FigureToCome, Hole, Ident, type Kind, Legend, Line, Lines, Measure, Meter, Pad, Read, type SharePart, Shares, type Span, Squares, Table, Target, Titled, Within } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import { dayOf, hourOf, lasts, shown } from "./words.ts";

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What it measured from a while before it fired, against its limit, and how many went wrong at the same hours. */
export type CoursePlan = { title: string; strip: boolean };
export const coursePlan = (incident: IncidentPage): CoursePlan | null => incident.course && { title: courseSaid(incident), strip: incident.course.strip !== null };
/** "Requests fail", "Went well", "Waiting": what the figure is a figure of. */
const courseSaid = ({ after, measure, name, metric, course }: IncidentPage) => metric || (after.startsWith("of ") ? upper(after.slice(3)) : (course?.budget || measure === "Count" ? upper(after) : measure) || name);
export function Course({ incident, plan: { title, strip }, height }: { incident?: IncidentPage; plan: CoursePlan; height: number }) {
  const course = incident?.course;
  if (!course) return <Target waiting title={title} height={height} strip={strip} />;
  const { start, step, values, goal, isLeast, unit } = course;
  const noun = course.budget ? "target" : "limit";
  const [over, under] = [`Above ${noun}`, `Below ${noun}`];
  return <Target title={title} start={start} step={step} values={values} goal={goal} isLeast={isLeast} sides={isLeast ? [over, under] : [under, over]} format={(value) => shown(value, unit)} isTime={unit === "s"} most={unit === "%" ? 100 : undefined} isNow={incident.to === null} mark={{ at: incident.from, label: `Fired ${say.at(incident.from, "full")}` }} strip={course.strip ?? undefined} height={height} />;
}
/** How long the chart of it is. */
export const courseLasts = ({ course }: IncidentPage) => course && say.length(Math.round((course.values.length * course.step) / 60_000) * 60_000);

export const COURSE_FIGURES: FigureToCome[] = [{ id: "now", label: "Current" }, { id: "limit", label: "Limit" }, { id: "spent", label: "Over the limit", beside: true }, { id: "told", label: "Channel", as: "text" }];
/** What it is now, its limit, how far past it, and whom it tells. */
export function standing(incident: IncidentPage): Figure[] {
  const { against, course, to, from, tells, top, unit } = incident;
  const ongoing = to === null;
  const until = to ?? incident.now;
  const seen = course ? (course.values as (number | null)[]).filter((value, i): value is number => value !== null && course.start + (i + 1) * course.step > from && course.start + i * course.step < until) : [];
  const worst = seen.length ? (course!.isLeast ? Math.min(...seen) : Math.max(...seen)) : course?.budget ? null : top;
  const now = ongoing ? nowSaid(against) || "–" : worst === null ? "–" : shown(worst, course?.unit ?? unit);
  const limit = course ? shown(course.goal, course.unit) : limitSaid(against);
  const isLeast = course?.isLeast ?? incident.under;
  const budget = course?.budget;
  const spent = ongoing || worst === null || !course?.goal || course.isLeast ? against.spent : worst / course.goal;
  const gauge = spent !== null && <Meter value={filled(spent)} of={1} limit={LIMIT_AT} bad={spent > 1} label={`${now}, limit ${limit}`} />;
  return [
    { id: "now", label: ongoing ? "Current" : isLeast ? "Lowest" : "Highest", ...say.read(now), ...(ongoing && { tone: "bad" as const }) },
    ...(limit ? [{ id: "limit", label: budget ? "Target" : "Limit", ...say.read(limit) }] : []),
    ...(budget ? [{ id: "spent", label: "Error budget", value: budget.may > 0 ? left(budget) : "None", ...(budget.failed > budget.may && ongoing && { tone: "bad" as const }), says: <><strong>{say.count(budget.may)}</strong> allowed <strong data-bad={ongoing || undefined}>{say.count(budget.failed)}</strong> failed</>, beside: gauge }]
      : spent === null ? [] : [{ id: "spent", label: isLeast ? "Under the limit" : "Over the limit", value: spent >= 1 ? say.count(spent) : say.share(spent), unit: spent >= 1 ? say.noun(spent, "time") : undefined, beside: gauge }]),
    tells.length ? { id: "told", label: tells.length > 1 ? "Channels" : "Channel", value: tells[0]!, as: "text" as const, note: tells.length > 1 ? `and ${say.count(tells.length - 1)} more` : undefined }
      : { id: "told", label: "Channel", value: "Not set up", as: "text" as const, tone: "bad" as const, beside: <ButtonLink kind="quiet" render={<Go to="/settings/channels" aria-label="Add a channel" />}>Add</ButtonLink> },
  ];
}
/** How much of it may still fail: under zero once too much did. */
const left = ({ may, failed }: { may: number; failed: number }) => { const part = Math.round((1 - failed / may) * 100); return `${part < 0 ? "−" : ""}${say.count(Math.abs(part))}%`; };

type Row = { id: string; kind: Kind; title: string; under: string; figure: string; to: Subject };
const row = columnsOf<Row>();
const ROWS: Columns<Row> = [
  row.accessor("title", { header: "Cause", cell: ({ row: { original: { kind, title, under } } }) => <Titled kind={kind} bad title={title}><Ident>{under}</Ident></Titled>, meta: { width: "minmax(0, 1fr)", waits: "pair" } }),
  row.accessor("figure", { header: "How much", cell: ({ getValue }) => <Read>{getValue()}</Read>, meta: { width: "104px", align: "end" } }),
];
/** As many lines as there is room for beside the timeline, of which each row of the cause takes one. */
const ROOM = 4;

/** As many issues as have a shade of their own: the others are one part. */
const PARTS = 2;

type Behind = { title: string; meta?: string; rows: Row[]; hit: { value: number; label: string } | null; parts: { title: string; of: SharePart[] } | null; list: { title: string; lines: { id: string; name: string; note?: string; figure: string; to?: Subject }[] } | null };
export type BehindPlan = { title: string; rows: number; hit: boolean; parts: string | null; list: { title: string; lines: number } | null; acts: number };
export const behindPlan = (incident: IncidentPage): BehindPlan => { const { title, rows, hit, parts, list } = behindOf(incident); return { title, rows: rows.length, hit: hit !== null, parts: parts?.title ?? null, list: list && { title: list.title, lines: list.lines.length }, acts: Number(Boolean(incident.behind?.queue.blocker?.run)) }; };

/** Whoever is in the way, or else the error behind it, then how many it holds back, then what they are made of. Never empty: what nothing explains has the times before. */
export function behindOf({ behind, errors, affected, past, before, watches, unit, now, course }: IncidentPage): Behind {
  const blocker = behind?.queue.blocker;
  const who = blocker && whoIs(blocker);
  const rows: Row[] = [
    ...(blocker && who ? [{ id: "blocker", kind: blocker.kind, title: `${upper(blocker.name)} ${blocker.kind === "worker" ? "is silent" : "refuses"}`, under: blocker.kind === "worker" ? behind.queue.id : blocker.why, figure: say.since(blocker.since, now), to: who }] : []),
    ...errors.slice(0, 1).map((one): Row => ({ id: one.fp, kind: "issue", title: one.title, under: watches, figure: say.times(one.n, "time"), to: { is: "issue", id: one.fp } })),
  ];
  const jam = blocker && behind.queue.jam;
  // One of them comes due every other minute: that one does not speak for all that the provider put off.
  const stands = jam && (jam.says === "put off" || affected?.kind !== "runs") ? jam : null;
  const hit = stands?.runs ? { value: stands.runs, label: `${say.noun(stands.runs, "run")} ${stands.says}` } : affected && { value: affected.total, label: { runs: `${say.noun(affected.total, "run")} waiting`, customers: `${say.noun(affected.total, "customer")} hit`, requests: `${say.noun(affected.total, "slow request")}` }[affected.kind] };
  const others = errors.slice(PARTS).reduce((sum, { n }) => sum + n, 0);
  // Of one issue alone it would say nothing: who was hit does.
  const parts = errors.length > 1 && rows.length < 2 ? { title: `${course?.strip?.label ?? "Errors"} by issue`, of: [...errors.slice(0, PARTS).map(({ fp, title, n }, nth): SharePart => ({ id: fp, label: title, value: n, ...(nth ? { as: "less" as const } : { bad: true }) })), ...(others ? [{ id: "others", label: "Other", value: others, as: "before" as const }] : [])] } : null;
  const list = parts ? null : listOf({ affected, past, before, unit, now }, ROOM - rows.length - (hit ? 1 : 0));
  return { title: blocker ? "Cause" : errors.length ? "Linked issue" : hit ? upper(hit.label) : list!.title, meta: blocker || !errors.length ? undefined : `Last seen ${say.at(errors[0]!.last)}`, rows, hit, parts, list };
}
function listOf({ affected, past, before, unit, now }: Pick<IncidentPage, "affected" | "past" | "before" | "unit" | "now">, most: number): NonNullable<Behind["list"]> {
  if (affected?.kind === "runs") return { title: "Oldest", lines: affected.rows.slice(0, most).map(({ id, about, customer, since }) => ({ id, name: about || id, note: customer, figure: say.since(since, now), to: { is: "run", id } })) };
  if (affected?.kind === "requests") return { title: "Slowest", lines: affected.rows.slice(0, most).map(({ id, customer, route, took }) => ({ id, name: route, note: customer, figure: say.length(took), to: { is: "trace", id } })) };
  if (affected) return { title: "Most hit", lines: affected.rows.slice(0, most).map(({ id, customer, errors }) => ({ id, name: customer, figure: `${say.count(errors)} failed`, to: { is: "account", id } })) };
  if (past?.rows.length) return { title: "Past the limit", lines: past.rows.slice(0, most).map(({ name, value, counted }) => ({ id: name, name, note: `of ${say.count(counted)}`, figure: shown(value, unit) })) };
  return { title: "Fired before", lines: before.toReversed().slice(0, most + 1).map(({ id, from, to, did }) => ({ id: String(id), name: `${dayOf(from)}, ${hourOf(from)}`, note: did || "Nobody acted", figure: lasts((to ?? now) - from), to: { is: "incident", id: String(id) } })) };
}

export function BehindBlock({ incident, plan, span }: { incident?: IncidentPage; plan: BehindPlan; span?: Span }) {
  const go = useGo();
  const of = incident && behindOf(incident);
  const blocker = incident?.behind?.queue.blocker;
  const lines = of ? of.list && <Lines label={of.list.title}>{of.list.lines.map(({ id, to, ...one }, nth) => (to ? <Line key={id} nth={nth} {...one} to={to} /> : <Line key={id} nth={nth} {...one} />))}</Lines> : plan.list && <Lines label={plan.list.title} waiting={plan.list.lines} />;
  const said = of?.list?.title ?? plan.list?.title;
  const isAlone = said === (of?.title ?? plan.title);
  return (
    <Block span={span} title={of?.title ?? plan.title} actions={of ? (of.meta ? <span>{of.meta}</span> : blocker?.run && <RunButton id={blocker.run} about={incident.behind!.queue.id} verb="requeue" on={{ job: incident.behind!.queue.id, stands: "held" }}>Hand over</RunButton>) : plan.acts > 0 && <Hole w={88} as="control" />}>
      {(of ? of.rows.length : plan.rows) > 0 && <Table fit bare pair label="Cause" columns={ROWS} rows={of?.rows} most={plan.rows} rowId={({ id }) => id} onOpen={(id) => { const { to, search } = toOf(of!.rows.find((one) => one.id === id)!.to); go(to, search); }} actions={({ kind, to }) => <ButtonLink kind="quiet" render={<Go {...toOf(to)} />}>{kind === "issue" ? "Open issue" : `Open ${kind}`}</ButtonLink>} empty="" />}
      {of ? of.hit && <Measure bad={incident.to === null} value={say.count(of.hit.value)} label={of.hit.label} aside={<Squares of={Array.from({ length: Math.min(of.hit.value, 24) }, () => "bad")} says={`${say.count(of.hit.value)} ${of.hit.label}`} />} /> : plan.hit && <Measure />}
      {of ? of.parts && <Within title={of.parts.title}><Pad><Shares parts={of.parts.of} format={say.count} label={of.parts.title} /><Legend of={of.parts.of.map((part) => ({ ...part, says: say.count(part.value) }))} /></Pad></Within> : plan.parts && <Within title={plan.parts}><Pad><Hole w="100%" as="bar" /><Hole w="60%" /></Pad></Within>}
      {of?.list?.lines.length === 0 ? <Empty kind="alert">First time in six months</Empty> : lines && (isAlone ? lines : <Within title={said!}>{lines}</Within>)}
    </Block>
  );
}
