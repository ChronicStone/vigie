import { useState } from "react";
import type { AlertPage, AlertRow, Caught, Then } from "@server/api/alerts.ts";
import type { Budget, Objective, Rule } from "@server/api/objectives.ts";
import { alertPageFn, deleteRuleFn, objectivePageFn, updateAlertFn } from "@web/fns/alerts.ts";
import { CHECKED, errorText, useAct, useFn } from "@web/lib/api.ts";
import { ahead, at, count, figure, length, often, times } from "@web/lib/say.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { type AlertActs, MoreActs, useAlertActs } from "./act.tsx";
import { limitSaid, nowSaid } from "./against.ts";
import { isNoisy, past } from "./caught.ts";
import { clockOf, minuteOf, ZONE } from "./quiet.ts";
import { watchedBy } from "./watched.ts";
import css from "./alerts.module.css";
import { secondsOf } from "./rule.ts";
import { useWatched } from "./watches.tsx";
import { quietSuggestion } from "./would-fire.ts";
import { Amount, Answer, Avatar, Block, Button, ButtonLink, Chart, ChartGroup, columnsOf, Confirm, Hole, Ident, Line, Lines, Measure, Pad, Pairs, State, Table, Tag, toast, type Columns, usePlan } from "../kit/index.ts";
import { Go, useGo } from "../shell/go.tsx";

const DAY = 86_400_000;
const CHART = 150;
/** Of the times before, the last ones. */
const MOST = 8;
/** An alert is looked at each minute: nothing it says is shorter. */
const lasted = (ms: number) => length(Math.max(60_000, ms));
const linkTo = (id: string) => <Go {...toOf({ is: "alert", id })} />;

/** What its rail holds, without a word of it: the wait of a rail before its list came is the one of last time. */
type Plan = Pick<AlertRow, "kind" | "sort" | "stands" | "clocked" | "over" | "right" | "tells"> & { isOpen: boolean; /** Nobody is told of it: its rail is another one. */ isUntold: boolean; /** What it cannot read stands in a block of its own. */ unread: string | null; /** It fires, and nothing measures it any more. */ isSilent: boolean };
/** The first of the list and one that somebody chose wait each by their own plan: opened again, the list is back on its first. */
const planned = (isChosen: boolean) => (isChosen ? "alert chosen" : "alert");
const FIRST: Plan = { kind: "bell" as AlertRow["kind"], sort: "value", stands: "firing", clocked: false, over: 2, right: 2, tells: 2, isOpen: true, isUntold: false, unread: null, isSilent: false };
const NOBODY = { id: 0, from: 0, owner: null };

/** The alert that is chosen: how it stands, whom it told, and the times before. Its row is known already, so only what the row does not say is waited for. */
export function Rail({ row, isChosen }: { row: AlertRow; isChosen: boolean }) {
  const { kind, sort, stands, clocked, over, right, tells, open } = row;
  usePlan<Plan>(planned(isChosen), { kind, sort, stands, clocked, over, right, tells, isOpen: open !== null, isUntold: Boolean(row.untold), unread: unreadOf(row), isSilent: row.silent !== null }, FIRST);
  return row.untold ? <Unwatched key={row.id} row={row} /> : <Watched key={row.id} row={row} />;
}
/** Before the list came. */
export function RailWaits({ isChosen }: { isChosen: boolean }) {
  const { isOpen, isUntold, unread, isSilent, ...plan } = usePlan<Plan>(planned(isChosen), undefined, FIRST);
  const row: AlertRow = { ...plan, id: "", name: "", only: "", after: "", measure: "", against: { goal: null, now: null, unit: "", spent: null, why: "waiting" }, since: null, silent: isSilent ? 0 : null, open: isOpen ? NOBODY : null, quietUntil: null, speed: null, error: null };
  return isUntold ? <Untold row={row} /> : <Parts row={row} unread={unread} />;
}
/** The name of that block, null without one: nothing is broken while it waits for a whole window, and one that is only silent says so beside its figure. */
const unreadOf = ({ stands, against, error, silent }: AlertRow) => (error === null || silent !== null ? null : stands === "unchecked" ? "Not checked" : against.now === null ? "Why" : "Not known");

function Watched({ row }: { row: AlertRow }) {
  const asked = useFn(alertPageFn, { id: row.id }, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<Parts row={row} />}>{(alert) => <Parts row={{ ...row, ...alert }} alert={alert} />}</Answer>;
}

const Now = ({ bad, of: { against, after } }: { bad: boolean; of: Pick<AlertRow, "against" | "after"> }) => (against.why === "waiting" ? <Measure /> : <Measure value={bad ? <strong className={css.now}><Amount>{nowSaid(against)}</Amount></strong> : nowSaid(against) || "–"} label={against.now === null ? undefined : after} aside={against.goal === null ? undefined : `Limit ${limitSaid(against)}`} />);

/** The blocks of one alert. `alert`: what its row does not say, once it is here. Each block has its place before. */
function Parts({ row, alert, unread = unreadOf(row) }: { row: AlertRow; alert?: AlertPage; unread?: string | null }) {
  const acts = useAlertActs(row);
  const { open, stands, error, silent } = row;
  const isKnown = row.id !== "";
  const tag = !isKnown ? undefined : silent !== null ? <Tag>Not known</Tag> : open ? <Tag>{lasted(Date.now() - open.from)}</Tag> : stands === "paused" ? <Tag tone="quiet">Paused</Tag> : stands === "unchecked" ? <Tag tone="quiet">Not checked</Tag> : undefined;
  return (
    <>
      <Block kind={isKnown ? row.kind : "bell"} tone={open && isKnown ? "bad" : undefined} title={isKnown ? row.name : <span data-wait=""><Hole w={120} /></span>} link={isKnown ? linkTo(row.id) : undefined} tag={tag} actions={isKnown && <>{alert && <MoreActs alert={alert} acts={acts} opens={open ? null : watchedBy(row)} isQuietBeside={isQuietOffered(row)} />}<ButtonLink render={linkTo(row.id)}>Open</ButtonLink></>} footer={<Foot row={row} acts={acts} />}>
        <Now of={row} bad={open !== null} />
        {alert ? <Drawn alert={alert} /> : <DrawnWaits row={row} />}
        {silent !== null && (isKnown ? <Pairs rows={[["Last measured", at(silent, "full")], open && ["Firing", lasted(Date.now() - open.from)]]} /> : <Pairs waiting={["Last measured", "Firing"]} />)}
      </Block>
      {unread && <Block kind={stands === "unchecked" ? "issue" : "clock"} tone={stands === "unchecked" ? "bad" : undefined} title={unread}><Pad of="why, in the rail">{error && <p>{error}</p>}</Pad></Block>}
      {!open && stands !== "paused" && isNoisy(row) && <Noisy row={row} alert={alert} acts={acts} />}
      <AlertBlock row={row} over={alert?.rule.window} then={alert?.does} />
      <Before n={row.over} isKnown={isKnown} caught={alert && past(alert.caught)} />
    </>
  );
}
function DrawnWaits({ row: { clocked, sort } }: { row: AlertRow }) {
  if (clocked) return <Pairs waiting={["Ran last", "Runs again by"]} />;
  return (
    <>
      <ChartGroup period={[0, 1]}><Chart waiting quiet title="" height={CHART} /></ChartGroup>
      {sort === "kept" && <Pairs waiting={["May fail", "Failed"]} />}
    </>
  );
}

/** What it measured, with its limit. Close to now while it fires, and four weeks of it, by their peaks, while it does not. */
function Drawn({ alert }: { alert: AlertPage }) {
  const { open, recent, weeks, failed, line, unit, now, against, clock } = alert;
  if (clock) return <Pairs rows={[["Ran last", at(clock.last, "full", now)], clock.due !== null && ["Runs again by", clock.due < now ? at(clock.due, "full", now) : `${at(clock.due, "full", now)}, ${ahead(clock.due, now)}`]]} />;
  if (failed) return <Kept days={failed.values} start={failed.start} goal={against.goal ?? 100} now={against.now} speed={alert.speed} bad={open !== null} />;
  const of = open ? recent : weeks;
  if (!of.values.some((value) => value !== null)) return null;
  const end = of.start + of.values.length * of.step;
  const say = (value: number) => figure(value, unit);
  return (
    <ChartGroup period={[of.start, end]} now={end}>
      <Chart title={alert.measure} quiet kind="line" combine="max" start={of.start} step={of.step} height={CHART} format={say} formatTick={say} series={[{ id: "value", label: alert.measure, tone: open ? "bad" : 1, values: of.values, fill: true }]} limit={line === null ? undefined : { value: line, label: "" }} wrong={open ? undefined : past(alert.caught).map(({ from, to }) => [from, to ?? end] as const)} />
    </ChartGroup>
  );
}

/** A share to keep: what failed each day against what may, and what is left of it. */
function Kept({ days, start, goal, now, speed, bad }: { days: readonly (number | null)[]; start: number; goal: number; now: number | null; speed: number | null; /** It is past its limit: the days that brought it there are said. */ bad: boolean }) {
  const may = 100 - goal;
  const say = (value: number) => figure(value, "%");
  return (
    <>
      {days.some((value) => value !== null) && (
        <ChartGroup period={[start, start + days.length * DAY]} now={start + days.length * DAY}>
          <Chart title="Failed each day" quiet kind="bars" combine="max" start={start} step={DAY} height={CHART} format={say} formatTick={say} series={[{ id: "failed", label: "Failed", tone: 1, values: days }]} limit={{ value: may, label: "" }} wrong={bad ? days.flatMap((value, i) => (value !== null && value > may ? [[start + i * DAY, start + (i + 1) * DAY] as const] : [])) : undefined} />
        </ChartGroup>
      )}
      <Pairs rows={[["May fail", say(may)], now !== null && ["Failed", say(Math.round((100 - now) * 100) / 100)], speed !== null && speed >= 1 && ["Last hour", `${count(speed)} times too fast`]]} />
    </>
  );
}

/** Nobody has it yet: whoever looks takes it, or has it keep quiet for a while. */
const isQuietOffered = ({ open, quietUntil, stands }: AlertRow) => open !== null && !open.owner && !quietUntil && stands !== "paused";
function Foot({ row, acts }: { row: AlertRow; acts: AlertActs }) {
  const { id, open, stands } = row;
  const watched = watchedBy(row);
  if (stands === "paused") return <Button kind="primary" working={acts.pausing} onClick={() => acts.pause(false)}>Start again</Button>;
  if (!open) return null;
  const around = watched && <ButtonLink render={<Go {...toOf(watched.of)} />}>{watched.says}</ButtonLink>;
  if (open.owner) return <><ButtonLink render={<Go {...toOf({ is: "incident", id: String(open.id) })} />}>Open incident</ButtonLink>{around}<Avatar name={open.owner} />{open.owner}</>;
  return <><Button kind="primary" disabled={id === ""} working={acts.taking} onClick={acts.take}>Take it</Button>{isQuietOffered(row) && <Button disabled={id === ""} working={acts.quieting} onClick={() => acts.quiet(30)}>Quiet 30 min</Button>}{around}</>;
}

/** What it watches, over how long, then whom it tells and what it starts, with what came of it. How many are told is known before their names. */
function AlertBlock({ row: { id, only, mono, measure, tells, untold }, over, then }: { row: AlertRow; over?: string; then?: readonly Then[] }) {
  const isKnown = id !== "";
  const n = then?.length ?? tells;
  return (
    <Block kind="settings" title="Alert" actions={isKnown && !untold && <ButtonLink render={linkTo(id)}>Change</ButtonLink>}>
      {isKnown ? <Pairs of="the alert" rows={[["Show", mono ? <Ident key="only">{only}</Ident> : only], measure !== "" && ["Metric", measure], over !== undefined && ["For", length(secondsOf(over) * 1000)], n === 0 && ["Then", <State key="then" tone="warn">Not notified</State>]]} /> : <Pairs of="the alert" waiting={["Show", "Metric", "For"]} />}
      {n > 0 && (
        <Lines label="Then">
          {then?.map((one, i) => <Line key={`${one.is} ${one.name}`} nth={i} name={one.name} note={one.why} to={one.trigger ? toOf({ is: "trigger", id: one.trigger }) : { to: "/settings/channels" }} {...cameOf(one)} />)
            ?? Array.from({ length: n }, (_, i) => <Line key={i} name={<span data-wait=""><Hole w={64 + ((i * 47) % 40)} /></span>} />)}
        </Lines>
      )}
    </Block>
  );
}
function cameOf({ word, at: when, bad, good }: Then) {
  if (!word) return {};
  if (bad || good) return { state: <State tone={bad ? "bad" : "good"}>{word}</State> };
  return { figure: when === undefined ? word : `${word} ${at(when)}` };
}

const row = columnsOf<Caught>();
const BEFORE: Columns<Caught> = [
  row.accessor("from", { header: "When", cell: ({ getValue }) => at(getValue()), meta: { width: "84px", waits: "word" } }),
  row.accessor("did", { header: "What was done", cell: ({ getValue }) => getValue() || "Nobody acted", meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor((one) => (one.to ?? 0) - one.from, { id: "lasted", header: "Lasted", cell: ({ getValue }) => lasted(getValue()), meta: { width: "104px", align: "end" } }),
];
/** `n`: how many times, which is known before what was done. */
function Before({ n, isKnown, caught }: { n: number; isKnown: boolean; caught?: readonly Caught[] }) {
  const go = useGo();
  const open = (id: string) => go(toOf({ is: "incident", id }).to);
  const many = caught?.length ?? n;
  return (
    <Block kind="clock" title="Before" meta={!isKnown ? undefined : many ? count(many) : "never"}>
      {many > 0 && <Table fit bare label={`Before, ${times(many, "time")}`} columns={BEFORE} rows={caught?.toReversed()} most={caught ? MOST : Math.min(n, MOST)} rowId={(one) => String(one.id)} onOpen={open} empty="" />}
    </Block>
  );
}

/** Nobody acts on it: quiet when it always fires at the same hour, else its limit is wrong, else it is of no use. */
function Noisy({ row, alert, acts }: { row: AlertRow; alert?: AlertPage; acts: AlertActs }) {
  const { over, right } = row;
  const hours = !alert || alert.rule.quiet || alert.inCode ? null : quietSuggestion(past(alert.caught).filter((one) => !one.right).map(({ from }) => minuteOf(from)));
  const quiet = useAct(updateAlertFn);
  const useHours = () => alert && hours && quiet.mutate({ id: row.id, rule: { ...alert.rule, quiet: { from: clockOf(hours.from), to: clockOf(hours.to), timezone: ZONE } } }, { onError: (error) => toast(errorText(error)) });
  if (row.id === "") return <Block kind="alert" title={<Hole w={88} />} ruled footer={<><Hole w={114} as="control" /><Hole w={70} as="control" /></>} />;
  return (
    <Block kind="alert" title={`Right ${count(right)} of ${count(over)}`} meta={`nobody acted on ${count(over - right)}`} ruled footer={<>{hours && <Button kind="primary" working={quiet.isPending} onClick={useHours}>{`Quiet ${clockOf(hours.from)} to ${clockOf(hours.to)}`}</Button>}<ButtonLink kind={hours ? "secondary" : "primary"} render={linkTo(row.id)}>Move the limit</ButtonLink><Button working={acts.pausing} onClick={() => acts.pause(true)}>Pause it</Button></>} />
  );
}

/** The alert that would tell somebody, ready to be saved. */
export const alertFor = (id: string, name: string): Address => {
  const [is, of] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  const rule = is === "budget" ? { when: { source: "slo-burn", slo: of }, above: 2, unit: "x", window: "1h" } : { when: { source: "rule-violation", rule: of }, above: 0, window: "1h" };
  return { to: "/alerts/new", search: { rule, name } };
};

/** An objective or a rule of the code: the same rail, and nobody is told. */
function Unwatched({ row }: { row: AlertRow }) {
  const env = useWatched();
  const asked = useFn(objectivePageFn, { env, id: row.id });
  return <Answer of={asked} waiting={<Untold row={row} />}>{(of: Objective) => <Untold row={row} of={of} />}</Answer>;
}
function Untold({ row, of }: { row: AlertRow; of?: Objective }) {
  const isKnown = row.id !== "";
  const [bad, add] = [isKnown && row.stands === "untold", alertFor(row.id, row.name)];
  return (
    <>
      <Block kind={isKnown ? row.kind : "bell"} tone={bad ? "bad" : undefined} title={isKnown ? row.name : <span data-wait=""><Hole w={120} /></span>} actions={of?.sort === "rule" && of.added && <Remove of={of} />} footer={isKnown ? <ButtonLink kind="primary" render={<Go {...add} />}>Alert me</ButtonLink> : <Hole w={78} as="control" />}>
        <Now of={row} bad={bad} />
        {!of ? (row.sort === "kept" ? <DrawnWaits row={row} /> : <Pairs waiting={["Last 24 h"]} />)
          : of.sort === "budget" ? <Kept days={of.days} start={startOf(of)} goal={of.goal} now={of.now} speed={of.speed} bad={bad} /> : <Pairs rows={[["Last 24 h", of.checked ? `${often(of.broken)} in ${times(of.checked, of.of)}` : `No ${of.of}`]]} />}
      </Block>
      <AlertBlock row={row} then={[]} />
      {row.over > 0 && <Broke n={row.over} of={of?.sort === "rule" ? of : undefined} />}
    </>
  );
}
const startOf = ({ days }: Budget) => new Date().setHours(0, 0, 0, 0) - (days.length - 1) * DAY;

const broke = columnsOf<Rule["last"][number]>();
const LAST: Columns<Rule["last"][number]> = [
  broke.accessor("at", { header: "When", cell: ({ getValue }) => at(getValue(), "full"), meta: { width: "minmax(0, 1fr)" } }),
  broke.accessor("n", { header: "How many", cell: ({ getValue }) => count(getValue()), meta: { width: "84px", align: "end" } }),
];
function Broke({ n, of }: { n: number; of?: Rule }) {
  const go = useGo();
  return <Block kind="traces" title="Before" meta={of ? count(of.broken) : undefined}><Table fit bare label={`Before, ${times(n, "time")}`} columns={LAST} rows={of?.last} most={n} rowId={({ trace }) => trace} onOpen={(id) => go(toOf({ is: "trace", id }).to)} empty="" /></Block>;
}

/** For a rule an agent wrote. One of the code goes with its line there. */
function Remove({ of }: { of: Rule }) {
  const [asks, setAsks] = useState(false);
  const remove = useAct(deleteRuleFn);
  return (
    <>
      <Button kind="quiet" onClick={() => setAsks(true)}>Delete</Button>
      <Confirm open={asks} onOpenChange={setAsks} title={`Delete "${of.name}"?`} action="Delete" keep="Keep it" onConfirm={() => remove.mutate({ id: of.id.slice("rule:".length) }, { onError: (error) => toast(errorText(error)) })}>
        {`Its ${of.of}s are not checked any more.`}
      </Confirm>
    </>
  );
}
