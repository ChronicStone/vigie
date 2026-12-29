import { useMemo, useState } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage, Caught } from "@server/api/alerts.ts";
import type { Around } from "@server/api/alert-times.ts";
import { useNow } from "@web/lib/clock.ts";
import { at, count, day, length } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { Amount, Answer, Block, ButtonLink, ByHour, Chart, ChartGroup, type Columns, columnsOf, Empty, EmptyToCome, Field, Hole, Icon, Legend, LimitMark, Line, Lines, Split, Switch, Table, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { Go, useGo } from "../shell/go.tsx";
import { Good } from "./address.tsx";
import css from "./alerts.module.css";
import { choiceIn, fits, isUnder, type Limit, LIMITS, limited, limitOf, at as limitAt, sayer } from "./limit.ts";
import { clockOf, minuteOf, minutesOf, within, ZONE } from "./quiet.ts";
import { isBeat, secondsOf } from "./rule.ts";
import { type Then, ThenBlock } from "./then.tsx";
import { pulled, same, type Trial, useTimes } from "./trial.ts";
import { closest, quietSuggestion } from "./would-fire.ts";

type Editing = { rule: AlertRule; change: (rule: AlertRule) => void };
type Fire = { id: string; from: number; to: number | null; top: number | null; right: boolean; did: string; around?: Around; /** It fired, and with this limit it would not. */ isOff?: boolean; /** It never fired: a day it came closest. */ isNear?: boolean };
/** What the next wait keeps of this page: how many times it fired, and what it has. */
type Plan = { fires: number; /** It never fired: those are the days it came closest. */ none: boolean; did: boolean; around: boolean; who: boolean };
const FIRST: Plan = { fires: 3, none: false, did: false, around: true, who: true };
const HEIGHT = { slim: 240, wide: 300 };

/** What is under the line of an alert: thirty days with its limit, each time it fires, and beside them the kinds of limit and who hears of it. `rule`: undefined while it is not known. */
export function AlertBody({ isNew = false, rule, change, trial, saved, name, metrics, tells, setQuiet }: { /** It is being made. */ isNew?: boolean; rule: AlertRule | undefined; change: (rule: AlertRule) => void; trial: Trial; saved?: AlertPage; name: string; metrics: readonly Metric[] | undefined; tells: Then; setQuiet: (quiet: AlertRule["quiet"]) => void }) {
  const go = useGo();
  const narrow = useNarrow();
  // What happened is the truth, until the rule is another one. Then those it would share keep what was done about them.
  const isReal = saved !== undefined && rule !== undefined && isMeasured(saved.asks ?? saved.rule, rule);
  const fires = useMemo(() => (isReal ? saved.caught.map((one) => ({ ...one, id: String(one.id), top: failedAt(rule, one.top) })) : trial.fired.map((one) => sharedWith(one, saved?.caught ?? []))), [isReal, rule, saved, trial.fired]);
  const under = rule !== undefined && isUnder(rule);
  const near = useMemo(() => (fires.length || !trial.curve ? NONE : closest(trial.curve, { under })), [fires, trial.curve, under]);
  const times = useTimes(rule, fires.length ? fires : near);
  const nearest = useMemo(() => near.map((one): Fire => ({ ...one, id: `near ${one.from}`, right: false, did: "", isNear: true, around: times?.get(one.from) })), [near, times]);
  const before = useTimes(isReal ? undefined : saved && (saved.asks ?? saved.rule), saved?.caught ?? NONE);
  const rows = useMemo(() => fires.map((one): Fire => ({ ...one, around: times?.get(one.from) })).toReversed(), [fires, times]);
  // Beside those it would fire stand those that it did, and that it no longer would.
  const all = useMemo(() => (isReal || !saved ? rows : [...rows, ...saved.caught.filter((one) => !fires.some((other) => meets(one, other))).map((one): Fire => ({ ...one, id: String(one.id), isOff: true, around: before?.get(one.from) }))].toSorted((a, b) => b.from - a.from)), [isReal, saved, rows, fires, before]);
  const { beats } = usePlan("an alert on a beat", rule && { beats: isBeat(rule) }, { beats: false });
  const isKnown = rule !== undefined && !(trial.curve === undefined && trial.isWaiting);
  // What stood around comes after the rest. A column that would be empty all the way down is not one.
  const page = isNew ? "a new alert" : "one alert";
  const was = usePlan<Plan>(page, undefined, FIRST);
  const shown = all.length ? rows : nearest;
  const has = (is: (one: Around) => boolean, before: "around" | "who") => (shown.every(({ around }) => around === undefined) ? was[before] : shown.some(({ around }) => around && is(around)));
  const plan = usePlan<Plan>(page, isKnown && !trial.lost ? { fires: Math.min(Math.max(1, all.length || nearest.length), 8), none: !all.length && nearest.length > 0, did: rows.some(({ did }) => did), around: has(({ at }) => at !== null, "around"), who: has(({ customers }) => (customers ?? 0) > 0, "who") } : undefined, FIRST);
  const now = useNow();
  const columns = useMemo(() => columnsFor({ unit: rule?.unit, under, did: plan.did, near: plan.around, who: plan.who, narrow, now }), [rule?.unit, under, plan.did, plan.around, plan.who, narrow, now]);
  const hasFires = isKnown ? all.length > 0 || (!beats && Boolean(trial.curve?.values.some((value) => value !== null))) : plan.fires > 0;
  const good = rule?.when.source === "address" ? <Good rule={rule} when={rule.when} change={change} saved={saved} /> : null;
  return (
    <Split label="Around this alert" rail={<>
      {!beats && <LimitBlock rule={rule} change={change} line={trial.line} metrics={metrics} />}
      <ThenBlock of={tells} />
      <Quiet rule={rule} set={setQuiet} fired={trial.lost ? undefined : rows} />
    </>}>
      {!saved && good}
      {(isKnown ? !(good && !trial.curve) && !(beats && rows.length) : true) && <Past alone={!hasFires && !good} page={page} rule={rule} change={change} trial={trial} fires={isKnown ? rows : undefined} fired={isReal || !saved ? undefined : saved.caught.length} name={name} silent={isReal ? saved.silent : null} />}
      {hasFires && <Block fills kind="bell" title={saved || !rule ? "Fired" : "Would fire"} actions={narrow && saved?.open ? <ButtonLink kind="primary" render={<Go {...toOf({ is: "incident", id: String(saved.open.id) })} />}>Open incident</ButtonLink> : saved && rows.length > 0 && rows.every(({ right }) => !right) && <span className={css.nobody}>Nobody acted</span>}>{!isKnown && plan.none && <EmptyToCome />}<Table fit={isKnown ? all.length > 0 : !plan.none} group={!isKnown && plan.none ? closestOf : undefined} before={{ rows: nearest, says: CLOSEST }} tall={plan.did} label="Each time it fires" columns={columns} rows={isKnown ? all : undefined} most={isKnown ? 200 : plan.fires} rowId={({ id }) => id} onOpen={isReal && all.length ? (id) => go(toOf({ is: "incident", id }).to) : undefined} empty="Not once in 30 days" /></Block>}
      {saved && good}
    </Split>
  );
}
/** What a share to keep was at its worst is written as how much of its budget was used. Here it stands under the curve of what failed. */
const failedAt = ({ when }: AlertRule, top: number | null) => (top !== null && when.source === "budget" ? (top / 100) * (100 - when.keep) : top);
/** The same thing measured, against the same limit: who hears of it and when changes nothing of what it did. */
export const isMeasured = (was: AlertRule, now: AlertRule) => same(apart(was), apart(now));
const apart = ({ notify: _notify, quiet: _quiet, condition: _condition, ...rule }: AlertRule) => Object.fromEntries(Object.entries(rule).toSorted(([a], [b]) => a.localeCompare(b)));
const NONE: readonly never[] = [];
const CLOSEST = "Closest";
const closestOf = () => CLOSEST;
const NEAR = 10 * 60_000;
const meets = (one: Pick<Fire, "from" | "to">, other: Pick<Fire, "from" | "to">) => one.from < (other.to ?? Infinity) + NEAR && (one.to ?? Infinity) > other.from - NEAR;
function sharedWith(one: Trial["fired"][number], caught: readonly Caught[]): Omit<Fire, "around"> {
  const was = caught.find((each) => meets(each, one));
  return { ...one, id: `at ${one.from}`, right: was?.right ?? false, did: was?.did ?? "" };
}

const row = columnsOf<Fire>();
/** Words of a person are a paragraph: they take a second line when the first is too short. */
const Wrote = ({ children, isOff }: { children: string; isOff?: boolean }) => <p className={isOff ? `${css.wrote} ${css.nobody}` : css.wrote} title={children}>{children}</p>;
const later = (value: string | null | undefined, isOff?: boolean) => (value === undefined ? <span data-wait=""><Hole w={72} /></span> : value ? <Wrote isOff={isOff}>{value}</Wrote> : "");
function columnsFor({ unit, under, did, near, who, narrow, now }: { now: number; unit: string | undefined; under: boolean; did: boolean; near: boolean; who: boolean; /** What stood around is then said with what was done. */ narrow: boolean }): Columns<Fire> {
  const say = sayer(unit);
  return [
    row.accessor("from", { header: "Fires", enableSorting: false, cell: ({ getValue, row: { original } }) => <span className={original.isOff ? css.nobody : undefined}>{at(getValue(), "full")}</span>, meta: { width: near || did ? "130px" : "minmax(136px, 1fr)", phone: near && !did ? "120px" : "minmax(0, 1fr)", waits: "word" } }),
    ...(near ? [row.display({ id: "at", header: "At that time", cell: ({ row: { original } }) => later(original.around && original.around.at, original.isOff), meta: { width: who ? "minmax(152px, 1fr)" : "minmax(201px, 1fr)", phone: did ? false : "minmax(0, 1fr)", waits: "name" } })] : []),
    ...(did ? [row.accessor("did", { header: "What was done", enableSorting: false, cell: ({ getValue, row: { original } }) => <Wrote>{[getValue() || "Nobody acted", narrow && original.around?.at].filter(Boolean).join(", ")}</Wrote>, meta: { width: "minmax(204px, 1.2fr)", phone: "under", waits: "name" } })] : []),
    row.accessor((one) => one.top ?? 0, { id: "top", header: under ? "Lowest" : "Highest", cell: ({ row: { original } }) => (original.top === null || original.isOff ? "" : <b className={original.isNear ? undefined : css.now}><Amount>{say(original.top)}</Amount></b>), meta: { width: unit === "s" ? "100px" : "88px", phone: unit === "s" ? "100px" : "88px", align: "end" } }),
    row.accessor((one) => (one.to ?? now) - one.from, { id: "lasted", header: "Lasted", cell: ({ getValue, row: { original } }) => (original.isNear ? "" : original.isOff ? <span className={css.nobody}>Would not fire</span> : length(Math.max(60_000, getValue()))), meta: { width: "120px", phone: false, align: "end" } }),
    ...(who ? [row.accessor((one) => one.around?.customers ?? 0, { id: "customers", header: "Customers", cell: ({ row: { original: { around } } }) => (around?.customers ? count(around.customers) : later(around && null)), meta: { width: "96px", phone: false, align: "end" } })] : []),
  ];
}

/** Thirty days of what it measures. Its limit is pulled by hand, and each time past it is red. */
function Past({ alone, page, rule, change, trial: { curve, line, was, refused, lost, isWaiting }, fires, fired, name, silent }: { /** Nothing is under it: it goes down to the end of the page. */ alone: boolean; /** Of a new one or of one that is kept: what the next wait keeps of it. */ page: string; rule: AlertRule | undefined; change: (rule: AlertRule) => void; trial: Trial; fires: readonly Fire[] | undefined; /** How many times it did, while another limit is tried. */ fired: number | undefined; name: string; /** Nothing measures it any more: since when. */ silent: number | null }) {
  const height = HEIGHT[useSlim() ? "slim" : "wide"];
  const legend = <Legend of={[{ id: "fires", label: fired === undefined ? "Fires" : "Would fire", bad: true, says: fires ? count(fires.length) : <Hole w={7} /> }, ...(fired === undefined ? [] : [{ id: "fired", label: "Fired", as: "before" as const, says: count(fired) }])]} />;
  const wait = <ChartGroup period={[0, 1]}><Chart waiting quiet title="" height={height} /></ChartGroup>;
  // A curve that begins late has nothing behind it: it is said, or its silence would read as calm.
  const late = curve ? curve.values.findIndex((value) => value !== null) * curve.step : -1;
  const said = silent !== null ? `Last measured ${at(silent, "full")}` : late > 36 * 3_600_000 ? `Since ${day(curve!.start + late)}` : undefined;
  const isKnown = rule !== undefined && (curve !== undefined || !isWaiting) && fires !== undefined;
  /** On a phone what is said in its head decides whether that takes a second line. */
  const plan = usePlan(`month of ${page}`, isKnown && !lost ? { counts: fires.length > 0 || late >= 0, says: late >= 0 && said ? said.length : 0 } : undefined, { counts: true, says: 0 });
  if (!isKnown) return <Block kind="chart" title="Last 30 days" meta={plan.says > 0 && <Hole w={7 * plan.says} />} actions={plan.counts && legend}>{wait}</Block>;
  const isKept = rule.when.source === "budget";
  const say = sayer(rule.unit);
  // A schedule ran or it did not: there is no height to draw, only the times it did not.
  const none = isBeat(rule) ? <Empty>Never late, never failed</Empty> : lost ? <Answer of={lost} waiting={wait}>{() => null}</Answer> : refused ? <Empty note={refused}>Nothing to draw</Empty> : !curve ? <Empty>Nothing to watch yet</Empty> : !curve.values.length ? <Empty>It is only read now</Empty> : curve.values.every((value) => value === null) ? <Empty>{curve.few ? `Never ${count(curve.few)} in ${length(secondsOf(rule.window) * 1000)}` : "Nothing measured in 30 days"}</Empty> : null;
  if (none || !curve) return <Block fills={alone} kind="chart" title="Last 30 days" actions={fires.length > 0 && legend}>{none}</Block>;
  const end = curve.start + curve.values.length * curve.step;
  const canMove = line !== null && !rule.sigma && rule.when.source !== "late" && !(rule.when.source === "question" && rule.when.than);
  const label = line === null ? "" : say(line);
  return (
    <Block fills={alone} kind="chart" title="Last 30 days" meta={said} actions={legend}>
      <ChartGroup period={[curve.start, end]} now={end}>
        <Chart
          title={name} quiet kind="line" combine={isUnder(rule) ? "min" : "max"} start={curve.start} step={curve.step} height={height} format={say} formatTick={say}
          series={[{ id: "value", label: isKept ? "Failed" : name, tone: 1, values: curve.values, fill: true }]}
          limit={line === null ? undefined : { value: line, label, was: was ?? undefined, ...(canMove && { onMove: (value: number) => change(limitAt(rule, isKept ? Math.round((100 - value) * 100) / 100 : value)), round: pulled(rule) }) }}
          wrong={fires.map(({ from, to }) => [from, to ?? end] as const)}
        />
      </ChartGroup>
    </Block>
  );
}

const WORDS: Record<Limit, string> = { value: "Over or under a value", kept: "Kept over time", each: "In each request", usual: "Unlike usual" };
/** The four kinds of limit, always at the same place. One that makes no sense for what is shown stays quiet. */
function LimitBlock({ rule, change, line, metrics }: Partial<Editing> & Pick<Editing, "change"> & { line: number | null; metrics: readonly Metric[] | undefined }) {
  // Some kinds only make sense for another question. Trying them and coming back finds what was there, until somebody asks something else.
  const [left, setLeft] = useState<{ asked: string; rules: Partial<Record<Limit, AlertRule>> }>({ asked: "", rules: {} });
  const choice = rule && metrics ? choiceIn(rule, metrics) : null;
  const now = rule && limitOf(rule);
  const asked = (rule: AlertRule) => { const its = choiceIn(rule, metrics ?? []); return its ? JSON.stringify([its.metric.key, its.how, its.only, its.by]) : ""; };
  const take = (to: Limit) => {
    if (!rule || !now || !metrics || to === now) return;
    const rules = left.asked === asked(rule) ? left.rules : {};
    const was = rules[to];
    const next = was ? { ...was, notify: rule.notify, quiet: rule.quiet } : limited(rule, to, choice, { metrics, line });
    setLeft({ asked: asked(next), rules: { ...rules, [now]: rule } });
    change(next);
  };
  return (
    <Block kind="settings" title="Limit">
      <Lines label="Limit" snug>
        {LIMITS.map((kind) => {
          const [isOn, can] = [kind === now, rule !== undefined && fits(kind, rule, choice)];
          const line = { name: <span className={css.kind} data-quiet={!isOn || undefined} data-off={!can || undefined}><LimitMark kind={kind} isOn={isOn} />{WORDS[kind]}</span>, isOn, state: isOn ? <span className={css.on}><Icon name="check" size={15} /></span> : undefined };
          return can ? <Line key={kind} {...line} onPress={() => take(kind)} /> : <Line key={kind} {...line} />;
        })}
      </Lines>
    </Block>
  );
}

/** The hours it only writes down, over those it fires at. While it has none, those that stand there are the hours it fires at when nobody acts, else the night. */
function Quiet({ rule, set, fired: found }: { rule: AlertRule | undefined; set: (quiet: AlertRule["quiet"]) => void; /** Left out: nothing said it. */ fired?: readonly Fire[] }) {
  const quiet = rule?.quiet;
  const fired = found ?? NONE;
  const hours = useMemo(() => quietSuggestion(fired.filter(({ right }) => !right).map(({ from }) => minuteOf(from))), [fired]);
  // Off, the two hours can be tried: what they would keep quiet is said, and nothing is kept.
  const [tried, setTried] = useState<{ from: string; to: string } | null>(null);
  const now = quiet ?? tried ?? { from: hours ? clockOf(hours.from) : "22:00", to: hours ? clockOf(hours.to) : "07:00" };
  const keep = (next: { from: string; to: string }) => set({ from: next.from, to: next.to, timezone: quiet?.timezone ?? ZONE });
  const change = (next: { from: string; to: string }) => (quiet ? keep(next) : setTried(next));
  const [from, to] = [minutesOf(now.from) ?? 0, minutesOf(now.to) ?? 0];
  const inside = fired.filter((one) => within(minuteOf(one.from), from, to)).length;
  return (
    <Block fills kind="clock" title="Quiet hours" actions={<span><Switch hideLabel on={quiet !== undefined} disabled={!rule} onChange={(on) => (on ? keep(now) : set(undefined))}>Quiet hours</Switch></span>} ruled>
      <div className={css.hours}><ByHour title="Fires by hour" at={fired.map((one) => minuteOf(one.from))} quiet={rule ? [from, to] : [0, 0]} says={found ? `${count(inside)} of ${count(fired.length)} from ${now.from} to ${now.to}` : `${now.from} to ${now.to}`} /></div>
      <Lines label="Quiet hours">
        {(["from", "to"] as const).map((end) => <Line key={end} name={end === "from" ? "From" : "To"} control={rule ? <Hour label={end === "from" ? "From" : "To"} value={now[end]} onChange={(next) => change({ ...now, [end]: next })} /> : <Hole w={96} as="control" />} />)}
        <Line name="Fired then" figure={rule && found ? (fired.length ? `${count(inside)} of ${count(fired.length)}` : "0") : <Hole w={48} />} />
      </Lines>
    </Block>
  );
}
function Hour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const keep = (next: string) => { const read = minutesOf(next); if (read !== null && clockOf(read) !== value) onChange(clockOf(read)); };
  const typed = (next: string) => { setText(next); if (next.length > 4) keep(next); };
  return <span className={css.hour}><Field label={label} hideLabel value={text ?? value} error={text !== null && text.length > 4 && minutesOf(text) === null ? "Like 22:00" : undefined} onValueChange={typed} onBlur={() => { if (text) keep(text); setText(null); }} /></span>;
}
