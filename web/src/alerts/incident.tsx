import { useState } from "react";
import type { Affected, Happened, IncidentPage } from "@server/api/incidents.ts";
import type { Impact, UpdateState } from "@server/api/status.ts";
import { judgeAlertFn, quietAlertFn, workIncidentFn } from "@web/fns/alerts.ts";
import { assigneesFn } from "@web/fns/issues.ts";
import { declareIncidentFn, postStatusUpdateFn } from "@web/fns/reliability.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { num } from "@web/lib/format.ts";
import { times } from "@web/lib/say.ts";
import { customerTo } from "../customers/words.ts";
import { RunButton } from "../shell/act.tsx";
import { issueTo, providerTo, queueTo, runTo, traceTo } from "../jobs/links.ts";
import { Beats, Block, Button, ButtonLink, Chart, ChartGroup, Checkbox, type Columns, columnsOf, Dialog, Empty, Feed, FeedItem, Field, type Figure, type FigureToCome, Hole, IconButton, Ident, type Kind, Menu, MenuItem, MenuLine, Meter, MiniBars, Read, Segmented, Select, type Span, Table, usePlan } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";
import { Go, useGo } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import css from "./alerts.module.css";
import { dayOf, hourOf, lasts, shown, topOf } from "./words.ts";

/** Everything a person does to one incident, from the list and from its page. */
export function useIncidentActs({ id, alert }: Pick<IncidentPage, "id" | "alert">) {
  const work = useAct(workIncidentFn);
  const quiet = useAct(quietAlertFn);
  const judge = useAct(judgeAlertFn);
  const me = useShellData().data?.me.name;
  const told = { onError: refused };
  return {
    me, working: work.isPending,
    give: (owner: string | null) => work.mutate({ id, owner }, told),
    note: (note: string, done: () => void) => work.mutate({ id, note }, { ...told, onSuccess: done }),
    quiet: (minutes: number) => quiet.mutate({ id: alert, minutes }, told),
    judge: (verdict: "right" | "expected") => judge.mutate({ id: alert, verdict }, told),
  };
}
type Acts = ReturnType<typeof useIncidentActs>;

export function MoreIncident({ incident, acts, kind }: { incident: IncidentPage; acts: Acts; kind?: "quiet" }) {
  const [gives, setGives] = useState(false);
  const go = useGo();
  const ongoing = incident.to === null;
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" label="More" kind={kind} />}>
        <MenuItem onSelect={() => go(`/alerts/${incident.alert}`)}>Open alert</MenuItem>
        <MenuLine />
        <MenuItem onSelect={() => setGives(true)}>Give it to</MenuItem>
        {ongoing && (incident.quietUntil ? <MenuItem onSelect={() => acts.quiet(0)}>{`Speak again now, not at ${hourOf(incident.quietUntil)}`}</MenuItem> : <><MenuItem onSelect={() => acts.quiet(30)}>Quiet 30 min</MenuItem><MenuItem onSelect={() => acts.quiet(480)}>Quiet 8 h</MenuItem></>)}
        {incident.last && <><MenuLine /><MenuItem onSelect={() => acts.judge("right")}>It was right to fire</MenuItem><MenuItem onSelect={() => acts.judge("expected")}>It should not have fired</MenuItem></>}
      </Menu>
      {gives && <Give incident={incident} acts={acts} onClose={() => setGives(false)} />}
    </>
  );
}

const NOBODY = "";
function Give({ incident, acts, onClose }: { incident: IncidentPage; acts: Acts; onClose: () => void }) {
  const people = useFn(assigneesFn, undefined);
  const [who, setWho] = useState(incident.owner ?? NOBODY);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="person" title="Give it to" actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => { acts.give(who || null); onClose(); }}>Save</Button></>}>
      <Select label="Person" options={[{ value: NOBODY, label: "Nobody" }, ...(people.data ?? [incident.owner].filter((name) => name !== null)).map((name) => ({ value: name, label: name }))]} value={who} onChange={setWho} />
    </Dialog>
  );
}

/** What stands on the page of an incident: which figures, which blocks and by which names. It waits by the plan of the last one. */
export interface IncidentPlan {
  kind: Kind;
  figures: FigureToCome[];
  owner: boolean;
  /** Buttons after the menu. */
  acts: number;
  cause: { kind: Kind; title: string; as: "beats" | "bars" | "line"; rows: number; acts: number; /** How many letters are said beside its title. */ said: number } | null;
  past: { title: string; one: string } | null;
  errors: boolean;
  hit: { kind: Kind; title: string; of: Affected["kind"] } | null;
  /** Lines of the timeline. */
  told: number;
  isLong: boolean;
  /** It fired before. */
  before: boolean;
}
const FIRST: IncidentPlan = { kind: "alert", figures: [["now", "Now"], ["hit", "Customers hit"], ["since", "Since"], ["before", "Fired before"], ["told", "Customers told"]].map(([id, label]) => ({ id: id!, label: label!, note: true })), owner: false, acts: 1, cause: { kind: "chart", title: "", as: "line", rows: 0, acts: 0, said: 0 }, past: null, errors: false, hit: null, told: 4, isLong: false, before: true };
const FEW = 9;
const PAGE = "an incident";
/** `of`: where it stands. Its page and the rail beside the list are not opened on the same one. */
export function useIncidentPlan(incident: IncidentPage | undefined, of = PAGE): IncidentPlan {
  return usePlan(of, incident && planOf(incident), FIRST);
}
function planOf(incident: IncidentPage): IncidentPlan {
  const { kind, owner, to, value, page, behind, past, under, errors, affected, happened } = incident;
  const said = figuresOf(incident).map(({ id, label, note }) => ({ id, label, ...(note && { note: true as const }) }));
  return { kind, figures: said, owner: Boolean(owner), acts: Number(to === null || Boolean(page.said)) + Number(to === null && !owner), cause: causeOf(incident), past: past?.total ? { title: pastSaid(past, under), one: groupOf(past)[0] } : null, errors: errors.length > 0, hit: affected && { ...hitSaid(affected, behind), of: affected.kind }, told: Math.min(happened.length, FEW) + Number(to === null && value !== null), isLong: happened.length > FEW, before: incident.before.length > 0 };
}

const cut = (text: string) => { const at = text.lastIndexOf(" "); return at < 0 ? { value: text } : { value: text.slice(0, at), unit: text.slice(at + 1) }; };
/** The measure, how many it hits, its worst, and what customers know. */
export function figuresOf(incident: IncidentPage): Figure[] {
  const { value, top, line, under, unit, measure, affected, behind, page, from, to, now: today, before, happened } = incident;
  const ongoing = to === null;
  const limit = line === null ? undefined : `fires ${under ? "under" : "over"} ${shown(line, unit)}`;
  const now = ongoing ? value : top;
  const worst = ongoing && top !== null && value !== null && Math.abs(top - value) > Math.abs(value) * 0.05;
  const queue = behind?.queue;
  const isDepth = measure === "Waiting";
  const told = happened.find(({ what }) => what === "told")?.says;
  return [
    ...(now === null ? [] : [{ id: "now", label: ongoing ? measure : under ? "Lowest" : "Highest", ...cut(shown(now, unit)), note: limit, ...(ongoing && { tone: "bad" as const }) }]),
    ...(queue && isDepth ? [{ id: "oldest", label: "Oldest", ...cut(shown(queue.oldest / 1000, "s")) }] : []),
    ...(affected && !(affected.kind === "runs" && isDepth) ? [{ id: "hit", label: { runs: `${upper(queue?.noun || "runs")} waiting`, customers: "Customers hit", requests: "Slow requests" }[affected.kind], value: num(affected.total) }] : []),
    ...(worst ? [{ id: "top", label: under ? "Lowest" : "Highest", ...cut(shown(top, unit)) }] : []),
    ...(ongoing ? [{ id: "since", label: "Since", value: dayOf(from) === dayOf(today) ? hourOf(from) : dayOf(from), note: told ? `${told.split(", ").length} told` : "nobody told" }] : []),
    { id: "before", label: "Fired before", ...(before.length ? { ...cut(times(before.length, "time")), note: `last ${dayOf(before.at(-1)!.from)}` } : { value: "Never" }) },
    ...(!ongoing && !page.said ? [] : [{ id: "told", label: "Customers told", value: page.said ? "Yes" : "No", note: page.said ? `at ${hourOf(page.said.at)}` : !page.isPublic ? "status page is private" : page.overall === "operational" ? "status page is green" : undefined }]),
  ];
}
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const hasCourse = ({ chart }: IncidentPage) => chart.values.some((value) => value !== null);
function causeOf(incident: IncidentPage): IncidentPlan["cause"] {
  const { behind, measure } = incident;
  const blocker = behind?.queue.blocker;
  if (behind?.worker && blocker) return { kind: "worker", title: "Cause", as: "beats", rows: behind.worker.rows.length, acts: blocker.run ? 2 : 1, said: blocker.name.length };
  if (behind?.provider && blocker) return { kind: "provider", title: "Cause", as: "bars", rows: 0, acts: 1, said: `${behind.provider.name}, ${blocker.why}`.length };
  return hasCourse(incident) ? { kind: "chart", title: measure, as: "line", rows: 0, acts: 0, said: 0 } : null;
}

/** How wide a letter is, more or less: on a phone a header whose words are long takes a second line. */
const LETTER = 7;
const holes = (n: number) => Array.from({ length: n }, (_, i) => <Hole key={i} w={88} as="control" />);
function CauseWait({ plan: { cause } }: { plan: IncidentPlan }) {
  if (!cause) return null;
  const { kind, title, as, rows, acts, said } = cause;
  const now = Date.now();
  return (
    <Block kind={kind} title={title || <Hole w={120} />} meta={said > 0 && <Hole w={said * LETTER} />} actions={acts > 0 && holes(acts)}>
      {as === "beats" ? <Beats waiting={rows} from={now - 3_600_000} to={now} now /> : <ChartGroup period={[now - 3_600_000, now]} now={now}><Chart waiting title={title} kind={as} quiet={as === "line"} height={as === "line" ? 200 : 150} series={as === "bars" ? REFUSED : undefined} /></ChartGroup>}
    </Block>
  );
}
const REFUSED = [{ id: "took", label: "Went through", tone: 1 }, { id: "refused", label: "Refused", tone: "bad" }] as const;

/** Who is in the way, seen at work: the worker that went silent, or the provider that refuses. The value itself when nobody is. */
export function Cause({ incident, plan }: { incident?: IncidentPage; plan: IncidentPlan }) {
  if (!incident) return <CauseWait plan={plan} />;
  const { behind, now } = incident;
  const blocker = behind?.queue.blocker;
  if (behind?.worker && blocker) {
    return (
      <Block kind="worker" tone="bad" title="Cause" meta={<Read>{blocker.name}</Read>} actions={<>{blocker.run && <RunButton id={blocker.run} about={behind.queue.id} verb="requeue" on={{ job: behind.queue.id, stands: "held" }} kind="primary">Hand over</RunButton>}<ButtonLink render={<Go to={blocker.run ? runTo(blocker.run) : "/jobs/workers"} />}>{blocker.run ? "Open run" : "Open worker"}</ButtonLink></>}>
        <Beats from={behind.worker.from} to={behind.worker.to} now rows={behind.worker.rows.map((one) => ({ name: one.name, beats: one.beats, bad: one.silent, note: one.silent ? `silent ${lasts(now - one.last)}` : `${num(one.perMinute < 10 ? one.perMinute : Math.round(one.perMinute))} a minute` }))} />
      </Block>
    );
  }
  if (behind?.provider && blocker) {
    const { provider } = behind;
    return (
      <Block kind="provider" tone="bad" title="Cause" meta={`${provider.name}, ${blocker.why}`} actions={<ButtonLink render={<Go to={providerTo(provider.host)} />}>{`Open ${provider.name}`}</ButtonLink>}>
        <ChartGroup period={[provider.start, provider.start + provider.asked.length * provider.step]} now={now}>
          <Chart title="Asked a minute" kind="bars" start={provider.start} step={provider.step} height={150} series={[{ ...REFUSED[0], values: provider.asked.map((n, i) => n - provider.refused[i]!) }, { ...REFUSED[1], values: provider.refused }]} />
        </ChartGroup>
      </Block>
    );
  }
  const { measure, to, from } = incident;
  if (!hasCourse(incident)) return null;
  return <Block kind="chart" title={measure} meta={to === null ? undefined : `${hourOf(from)} to ${hourOf(to)}`}><Course incident={incident} height={200} /></Block>;
}

/** The value from an hour before it fired to half an hour after it stopped, against its line. */
export function Course({ incident, height }: { incident: IncidentPage; height: number }) {
  const { chart, line, unit, measure, from, to } = incident;
  if (!hasCourse(incident)) return null;
  const end = chart.start + chart.values.length * chart.step;
  return (
      <ChartGroup period={[chart.start, end]} now={to === null ? end : undefined}>
        <Chart title={measure} quiet kind="line" start={chart.start} step={chart.step} height={height} format={(one) => shown(one, unit)} max={topOf(unit, Math.max(line ?? 0, ...chart.values.map((one) => one ?? 0)))} series={[{ id: "value", label: measure, tone: 1, values: chart.values, fill: true }]} wrong={[[from, to ?? end]]} limit={line === null ? undefined : { value: line, label: "" }} />
      </ChartGroup>
  );
}

type Fault = IncidentPage["errors"][number];
const fault = columnsOf<Fault>();
const FAULTS: Columns<Fault> = [
  fault.accessor("title", { header: "Error", meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  fault.accessor((one) => one.bars.join(), { id: "bars", header: "When", enableSorting: false, cell: ({ row: { original } }) => <MiniBars values={original.bars} bad />, meta: { width: "176px", phone: false, roomy: true, waits: "bar" } }),
  fault.accessor("n", { header: "Times", cell: (cell) => num(cell.getValue()), meta: { width: "80px", align: "end" } }),
  fault.accessor("last", { header: "Last", cell: (cell) => hourOf(cell.getValue()), meta: { width: "80px", align: "end" } }),
];
export function Errors({ errors, span }: { /** Undefined while it waits. */ errors: Fault[] | undefined; span?: Span }) {
  const go = useGo();
  return <Block span={span} kind="issue" title="Errors" meta={errors?.length}><Table fit label="Errors behind it" columns={FAULTS} rows={errors} rowId={(one) => one.fp} onOpen={(fp) => go(issueTo(fp))} empty="" /></Block>;
}

type Past = NonNullable<IncidentPage["past"]>["rows"][number];
const past = columnsOf<Past>();
const OF: Record<string, readonly [one: string, many: string]> = { route: ["Route", "Routes"], kind: ["Job", "Jobs"], host: ["Provider", "Providers"], account: ["Customer", "Customers"], user: ["Person", "People"], service: ["Service", "Services"], release: ["Release", "Releases"] };
const groupOf = ({ of }: NonNullable<IncidentPage["past"]>) => (of.length === 1 && OF[of[0]!]) || (["Group", "Groups"] as const);
const pastSaid = (found: NonNullable<IncidentPage["past"]>, under: boolean) => `${groupOf(found)[1]} ${under ? "under" : "over"} the limit`;
const pathTo = ({ opens }: Past) => (!opens ? null : opens.of === "kind" ? queueTo(opens.id) : opens.of === "host" ? providerTo(opens.id) : customerTo({ of: opens.of, id: opens.id }));
/** An alert that asks group by group: every one past its line, the furthest first. */
export function PastLimit({ incident, plan: { title, one } }: { incident?: IncidentPage; plan: NonNullable<IncidentPlan["past"]> }) {
  const go = useGo();
  const { past: found, unit = "", measure = "", to } = incident ?? {};
  const columns: Columns<Past> = [
    past.accessor("name", { header: one, cell: (cell) => (one === "Customer" || one === "Person" ? cell.getValue() : <Ident>{cell.getValue()}</Ident>), meta: { width: "minmax(0, 1fr)" } }),
    past.accessor("counted", { header: "Measured on", cell: (cell) => num(cell.getValue()), meta: { width: "112px", align: "end", phone: false } }),
    past.accessor("value", { header: measure, cell: (cell) => shown(cell.getValue(), unit), meta: { width: "112px", align: "end" } }),
  ];
  return (
    <Block kind="alert" title={title} meta={found && `${num(found.total)}${found.more ? " or more" : ""}${to === null ? "" : ", when it fired"}`}>
      <Table fit label={title} columns={columns} rows={found?.rows} most={50} rowId={(row) => row.opens?.id ?? row.name} onOpen={(id) => { const path = pathTo(found!.rows.find((row) => (row.opens?.id ?? row.name) === id)!); if (path) go(path); }} empty="" />
    </Block>
  );
}

type Run = Extract<Affected, { kind: "runs" }>["rows"][number];
const run = columnsOf<Run>();
const runsAt = (now: number, oldest: number): Columns<Run> => [
  run.accessor("about", { header: "Run", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(112px, 0.5fr)", phone: "104px" } }),
  run.accessor("customer", { header: "Customer", meta: { width: "minmax(0, 1fr)" } }),
  run.accessor((one) => now - one.since, { id: "since", header: "Since", enableSorting: false, cell: (cell) => <span className={css.since}><Meter value={cell.getValue()} of={oldest} label={lasts(cell.getValue())} /></span>, meta: { width: "200px", phone: false } }),
  run.accessor((one) => now - one.since, { id: "waited", header: "Waiting", cell: (cell) => lasts(cell.getValue()), meta: { width: "108px", align: "end" } }),
];
type Client = Extract<Affected, { kind: "customers" }>["rows"][number];
const client = columnsOf<Client>();
const CLIENTS: Columns<Client> = [
  client.accessor("customer", { header: "Customer", meta: { width: "minmax(0, 1fr)" } }),
  client.accessor("errors", { header: "Failed", cell: (cell) => num(cell.getValue()), meta: { width: "80px", align: "end" } }),
  client.accessor("last", { header: "Last", cell: (cell) => hourOf(cell.getValue()), meta: { width: "80px", align: "end" } }),
];
type Slow = Extract<Affected, { kind: "requests" }>["rows"][number];
const slow = columnsOf<Slow>();
const SLOW: Columns<Slow> = [
  slow.accessor("route", { header: "Route", cell: ({ row: { original: { method, route } } }) => <Ident lead={method}>{route || "No route"}</Ident>, meta: { width: "minmax(0, 1.4fr)" } }),
  slow.accessor("customer", { header: "Customer", cell: (cell) => cell.getValue() || <span className={css.nobody}>Not signed in</span>, meta: { width: "minmax(0, 1fr)", phone: false } }),
  slow.accessor("at", { header: "At", cell: (cell) => hourOf(cell.getValue()), meta: { width: "80px", align: "end" } }),
  slow.accessor("took", { header: "Took", cell: (cell) => shown(cell.getValue(), "ms"), meta: { width: "88px", align: "end" } }),
];
function hitSaid({ kind }: Affected, behind: IncidentPage["behind"]): { kind: Kind; title: string } {
  if (kind === "runs") return { kind: "queue", title: `${upper(behind?.queue.noun || "runs")} waiting` };
  return kind === "customers" ? { kind: "person", title: "Customers hit" } : { kind: "clock", title: "Slowest requests" };
}
/** Who it hits: what waits, customers whose work failed, or the slowest answers. */
export function Hit({ incident, plan: { of, ...named }, span }: { incident?: IncidentPage; plan: NonNullable<IncidentPlan["hit"]>; span?: Span }) {
  const said = { ...named, span };
  const go = useGo();
  const { affected, now = 0 } = incident ?? {};
  const table = { fit: true, label: said.title, most: 50, rowId: (one: { id: string }) => one.id, empty: "" } as const;
  if (of === "runs") {
    const found = affected?.kind === "runs" ? affected : undefined;
    return <Block {...said} meta={found && num(found.total)} actions={found ? <ButtonLink render={<Go to={queueTo(found.queue)} />}>Open queue</ButtonLink> : holes(1)}><Table {...table} columns={runsAt(now, now - (found?.rows[0]?.since ?? 0))} rows={found?.rows} onOpen={(id) => go(runTo(id))} /></Block>;
  }
  if (of === "customers") {
    const found = affected?.kind === "customers" ? affected : undefined;
    return <Block {...said} meta={found && num(found.total)}><Table {...table} columns={CLIENTS} rows={found?.rows} onOpen={(id) => go(customerTo({ of: "accounts", id }))} /></Block>;
  }
  const found = affected?.kind === "requests" ? affected : undefined;
  return <Block {...said} meta={found && `${num(found.total)} over the limit`}><Table {...table} columns={SLOW} rows={found?.rows} onOpen={(id) => go(traceTo(id))} /></Block>;
}

const ICON: Record<Happened["what"], Kind> = { began: "alert", ended: "clock", told: "message", public: "message", work: "person", release: "release", cause: "worker" };
export function TimelineWait({ plan: { told, isLong }, of = PAGE, span }: { plan: IncidentPlan; of?: string; span?: Span }) {
  return <Block span={span} kind="clock" title="Timeline" actions={isLong && <Hole w={40} as="control" />} ruled footer={<div className={css.tried}><span><Hole w="100%" as="control" /></span><Hole w={48} as="control" /></div>}><Feed label={of} waiting={told} /></Block>;
}
/** What happened and what people tried, the newest first. */
export function Timeline({ incident, acts, of = PAGE, span }: { incident: IncidentPage; acts: Acts; of?: string; span?: Span }) {
  const { happened, line, under, unit, measure, value, to, now, affected, behind } = incident;
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const add = () => { if (text.trim()) acts.note(text.trim(), () => setText("")); };
  const today = dayOf(to ?? now);
  const at = (time: number) => (dayOf(time) === today ? hourOf(time) : dayOf(time));
  const limit = line === null ? "" : ` ${shown(line, unit)}`;
  const say = ({ what, who, says }: Happened) => {
    switch (what) {
      case "began": return limit ? `Fired, ${under ? "under" : "over"}${limit}` : "Fired, unusual";
      case "ended": return limit ? `Back ${under ? "over" : "under"}${limit}` : "Back to usual";
      case "told": return says ? `Told ${says}` : "Nobody to tell";
      case "public": return <><b>{who ?? "Someone"}</b> told customers: {says}</>;
      case "work": return <><b>{who}</b> {says}</>;
      default: return says;
    }
  };
  return (
    <Block
      span={span}
      kind="clock"
      title="Timeline"
      actions={happened.length > FEW && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}
      ruled
      footer={<div className={css.tried}><span><Field label="What did you try?" hideLabel placeholder={to === null ? "What did you try?" : "What was it?"} value={text} maxLength={2000} onValueChange={(next: string) => setText(next)} onEnter={add} /></span><Button working={acts.working} onClick={add}>Add</Button></div>}
    >
      <Feed label={of}>
        {to === null && value !== null && <FeedItem at="Now" kind="alert" bad>{affected?.kind === "runs" ? `${num(affected.total)} ${behind?.queue.noun || "runs"} waiting` : limit ? `Still ${under ? "under" : "over"}${limit}` : `${measure}, ${shown(value, unit)}`}</FeedItem>}
        {(all ? happened : happened.slice(0, FEW)).map((one, i) => <FeedItem key={`${one.at} ${i}`} at={at(one.at)} by={one.what === "work" || one.what === "public" ? one.who : undefined} kind={ICON[one.what]} bad={to === null && (one.what === "began" || one.what === "cause")}>{say(one)}</FeedItem>)}
      </Feed>
    </Block>
  );
}

const IMPACTS: { value: Exclude<Impact, "maintenance">; label: string }[] = [{ value: "minor", label: "Slower" }, { value: "major", label: "Partly down" }, { value: "critical", label: "Down" }];
const STATES: { value: Exclude<UpdateState, "scheduled">; label: string }[] = [{ value: "investigating", label: "Looking" }, { value: "identified", label: "Found" }, { value: "monitoring", label: "Fixed, watching" }, { value: "resolved", label: "Over" }];
/** Words for the status page: the first ones open an incident there, the next ones add to it. */
export function Write({ incident: { id, alert, name, page, to }, onClose }: { incident: IncidentPage; onClose: () => void }) {
  const declare = useAct(declareIncidentFn);
  const update = useAct(postStatusUpdateFn);
  const open = page.said && !page.said.over ? page.said : null;
  const [title, setTitle] = useState(name);
  const [text, setText] = useState("");
  const [impact, setImpact] = useState<(typeof IMPACTS)[number]["value"]>("minor");
  const [state, setState] = useState<(typeof STATES)[number]["value"]>(to === null ? "investigating" : "resolved");
  const [parts, setParts] = useState<string[]>(() => page.parts.filter(({ key }) => key === `alert:${alert}`).map(({ key }) => key));
  const [errors, setErrors] = useState<{ title?: string; text?: string }>({});
  const send = () => {
    const wrong = { ...(!open && !title.trim() && { title: "Say what is wrong" }), ...(!text.trim() && { text: "Write what customers will read" }) };
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    const told = { onSuccess: onClose, onError: (error: Error) => setErrors({ text: errorText(error) }) };
    if (open) update.mutate({ incidentId: open.id, state, message: text }, told);
    else declare.mutate({ title, impact, monitors: [...new Set([...parts, `alert:${alert}`])], state, message: text, firedId: id }, told);
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()} kind="message" title={open ? open.title : "Write to customers"} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={declare.isPending || update.isPending} onClick={send}>{page.isPublic ? "Publish" : "Save on the private page"}</Button></>}>
      <div className={css.form}>
      {!open && <Field label="What is wrong" value={title} error={errors.title} maxLength={120} onValueChange={(next: string) => setTitle(next)} />}
      <Field label="What customers read" lines={4} value={text} error={errors.text} maxLength={2000} onValueChange={(next: string) => { setText(next); setErrors({}); }} />
      {!open && <Segmented label="How bad" options={IMPACTS} value={impact} onChange={setImpact} />}
      <Segmented label="Where it stands" options={STATES} value={state} onChange={setState} />
      {!open && page.parts.length > 0 && <div className={css.parts} role="group" aria-label="What it touches">{page.parts.map(({ key, name: part }) => <Checkbox key={key} on={parts.includes(key)} onChange={(on) => setParts(on ? [...parts, key] : parts.filter((one) => one !== key))}>{part}</Checkbox>)}</div>}
      </div>
    </Dialog>
  );
}

export const incidentTag = ({ from, to, now }: Pick<IncidentPage, "from" | "to" | "now">) => (to === null ? `Firing ${lasts(now - from)}` : `Lasted ${lasts(to - from)}`);
export const NoIncident = () => <Empty kind="alert" action={<ButtonLink render={<Go to="/alerts" />}>Alerts</ButtonLink>}>Nothing fired in 30 days</Empty>;
