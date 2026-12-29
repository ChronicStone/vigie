import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import type { SessionRow, triggerChoices } from "@server/api/triggers.ts";
import type { Only, Rights, Trigger } from "@server/triggers/model.ts";
import { askAgentFn, triggerPastFn } from "@web/fns/triggers.ts";
import { at, count, day, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { HELD, heldInPast } from "../../../server/triggers/limits.ts";
import { kindOf as channelKind, type Then, ThenBlock } from "../alerts/then.tsx";
import { Answer, Asks, Block, Button, ButtonLink, Cell, columnsOf, Confirm, CopyButton, Empty, Hole, Legend, Line, Lines, Menu, MenuCheck, MenuChoice, MenuItem, MenuLine, Split, State, Switch, Table, Tag, usePlan, type Columns } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { type Held, PastBars, PastWait } from "./past.tsx";
import { pageOf, sessionColumns } from "./sessions.tsx";
import css from "./triggers.module.css";
import { kindOf, ofAlerts, tellsWith, thenOf, WHEN } from "./words.ts";

export type Choices = ReturnType<typeof triggerChoices>;
export type Draft = { when: Trigger["when"]; only: Only; tells: string[] | null; aDay: number; rights: Rights };
/** What of it is decided elsewhere: an alert says what it is about, a file says everything. */
type Fixed = { rule?: boolean; tells?: boolean };
type Agent = Choices["agents"][number];

const WHENS = (Object.keys(WHEN) as Trigger["when"][]).map((value) => ({ value, label: WHEN[value] }));
const EVERY = "*";
const ANY = "any";
const OVERS = [1, 5, 10, 20, 50, 100];
const A_DAY = [1, 2, 3, 5, 10];
const DAY = 86_400_000;
const LEFT = "Left out";
const WOULD: Record<string, string> = { Starts: "Would start", Tells: "Would tell" };
const overOf = (over: number | undefined) => (over === undefined ? "Any" : `Over ${count(over)}`);
const perDay = (n: number) => `${n} a day`;
/** A number that is not in the list is still the one that is chosen. */
const withOwn = (list: readonly number[], own: number | undefined) => (own === undefined || list.includes(own) ? list : [...list, own].toSorted((a, b) => a - b));

export const agentOf = ({ tells }: Pick<Draft, "tells">, { agents }: Choices) => agents.find(({ name }) => tells?.includes(name));

const stepsOf = (text: string) => { const steps = text.split("\n").filter((line) => /^\d+\. /.test(line)); return steps.length ? steps : [text]; };

/** What stands on the page of a trigger, for its next wait. */
interface Plan { cells: string[]; word: string; /** Its agent gets this many steps. */ steps: number; /** Something would have started it. */ some: boolean; /** How many letters say how much. */ says: number; /** So many it started. */ sessions: number }
const FIRST: Plan = { cells: ["When", "Only", "Customers", "Then"], word: "Tells", steps: 0, some: true, says: 9, sessions: 0 };
export function EditorWait({ of }: { of: "new" | "saved" }) {
  const plan = usePlan(`trigger ${of}`, undefined, FIRST);
  const { cells, word, steps, some, sessions } = plan;
  return (
    <>
      <Asks tall>{cells.map((label) => <Cell key={label} label={label} value={<Hole w={72} />} isFixed />)}</Asks>
      <Split label="Around this trigger" rail={<><ThenBlock of={{ ones: undefined, names: [] }} />{steps > 0 && <RailWait steps={steps} />}</>}>
        <Block kind="chart" title="Last 30 days" {...headOf(plan)}><PastWait /></Block>
        {sessions > 0 && <Sessions rows={sessions} />}
        {some && <Block kind="issue" title={WOULD[word]}><Table fit label={word} columns={WAITS} rows={undefined} rowId={({ id }) => String(id)} empty="" /></Block>}
      </Split>
    </>
  );
}
/** How much of it there is and what each colour is, before they are counted: on a phone they have a line of their own. */
const headOf = ({ some, says, word }: Plan) => some && { meta: <Hole w={7 * says} />, actions: <Legend of={[{ id: "starts", label: word, says: <Hole w={8} /> }, { id: "held", label: LEFT, as: "code", says: <Hole w={8} /> }]} /> };
const RailWait = ({ steps }: { steps: number }) => (
  <>
    <Block kind="key" title="Rights"><Lines label="Rights" snug waiting={ASKS.length + 2} /></Block>
    <Block kind="message" title="Prompt" actions={<Hole w={48} as="control" />}><div className={css.prompt}>{Array.from({ length: steps }, (_, i) => <p key={i}><Hole w={`${88 - ((i * 17) % 40)}%`} /></p>)}</div></Block>
  </>
);

/** Nobody would hear of it: it cannot be kept. */
export const isForNobody = ({ tells }: Pick<Draft, "tells">) => tells?.length === 0;

/** One trigger, saved or not: when, only and then, what it would have done, and what its agent gets. */
export function Editor({ draft, change, choices, fixed = {}, mayStart, as, saved, sessions, asksWhom = false }: { /** It was to be kept with nobody in it: the cell says that one is needed. */ asksWhom?: boolean; /** Which wait it leaves its plan to. */ as: "new" | "saved"; draft: Draft; /** What is kept, while it is changed. */ saved?: Draft; /** Those it started. */ sessions?: SessionRow[]; change: (draft: Draft) => void; choices: Choices; fixed?: Fixed; /** Whoever looks may start an agent. */ mayStart: boolean }) {
  const { when, only, aDay } = draft;
  const agent = agentOf(draft, choices);
  const isAlert = ofAlerts(when);
  const { over, ...about } = only;
  const asked = useQuery({ queryKey: ["trigger-past", when, about], queryFn: () => triggerPastFn({ data: { when, only: about } }), placeholderData: keepPreviousData, staleTime: 60_000 });
  const past = asked.data;
  const all = useMemo(() => (past ? heldInPast(past.events, { over, limits: agent ? { aDay } : null }).toReversed() : undefined), [past, over, agent, aDay]);
  const starts = all?.filter(({ held }) => !held).length ?? 0;
  const things = all && past && times(all.length, isAlert ? "alert" : "issue").replace(" ", past.isCut ? "+ " : " ") + (past.since > past.from + DAY ? ` since ${day(past.since)}` : "");
  const word = agent ? "Starts" : "Tells";
  const isMoved = saved !== undefined && saved.only.over !== over;
  const plan = usePlan<Plan>(`trigger ${as}`, all && { cells: ["When", "Only", ...(isAlert ? [] : ["Customers"]), ...(agent ? ["At most"] : []), "Then"], word, steps: agent ? stepsOf(agent.prompt).length : 0, some: all.length > 0, says: things ? things.length : 0, sessions: Math.min(8, sessions?.length ?? 0) }, FIRST);
  const move = (next: number | undefined) => change({ ...draft, only: { ...about, ...(next !== undefined && { over: next }) } });
  return (
    <>
      <RuleCells draft={draft} saved={saved} change={change} choices={choices} fixed={fixed} isAgent={agent !== undefined} asksWhom={asksWhom && isForNobody(draft)} />
      <Split label="Around this trigger" rail={<>
        <ThenBlock of={thenFrom(draft, change, choices, fixed)} />
        {agent && <><RightsOf draft={draft} change={change} choices={choices} isFixed={!mayStart} /><Prompt text={agent.prompt} own={agent.kind === "agent"} id={agent.id} /></>}
      </>}>
        <Block kind="chart" title="Last 30 days" {...(all ? { meta: things, actions: all.length > 0 && <Legend of={[{ id: "starts", label: word, says: count(starts) }, { id: "held", label: LEFT, as: "code", says: count(all.length - starts) }]} /> } : !asked.isError && headOf({ ...plan, word }))}>
          <Answer of={asked} waiting={<PastWait />}>
            {({ to }) => (!all?.length ? <Empty kind={kindOf(when)}>{isAlert ? "No alert" : "No issue"}</Empty>
              : <PastBars of={all} to={to} over={over} was={isMoved ? (saved.only.over ?? 0) : undefined} word={word} unit={isAlert ? "minute" : "customer"} onOver={isAlert || fixed.rule ? undefined : move} />)}
          </Answer>
        </Block>
        {sessions && sessions.length > 0 && <Sessions rows={sessions} />}
        {(past || !asked.errorUpdateCount) && all?.length !== 0 && <Starts rows={all} draft={draft} agent={agent && mayStart ? agent : undefined} word={word} />}
      </Split>
    </>
  );
}

/** Everyone it can tell, each with its switch. While nobody is named, all of them hear of it. */
function thenFrom(draft: Draft, change: (draft: Draft) => void, choices: Choices, fixed: Fixed): Then {
  const { tells } = draft;
  const names = choices.channels.map(({ name }) => name);
  const turn = (name: string, on: boolean) => { const next = tellsWith(tells, name, on, names); change({ ...draft, tells: next.length > 0 && next.length === names.length ? null : next }); };
  const ones = [
    ...choices.channels.map((channel) => ({ name: channel.name, kind: channelKind(channel), isOn: tells?.includes(channel.name) ?? true, ...(!fixed.tells && { turn: (on: boolean) => turn(channel.name, on) }) })),
    ...choices.agents.filter(({ name }) => !fixed.rule || tells?.includes(name)).map(({ name }) => ({ name, kind: "agent" as const, isOn: tells?.includes(name) ?? false, ...(!fixed.tells && !fixed.rule && { turn: (on: boolean) => change({ ...draft, tells: on ? [name] : [] }) }) })),
  ];
  return { ones, names: ones.filter(({ isOn }) => isOn).map(({ name }) => name) };
}

function RuleCells({ draft, saved, change, choices, fixed, isAgent, asksWhom }: { asksWhom: boolean; draft: Draft; saved: Draft | undefined; change: (draft: Draft) => void; choices: Choices; fixed: Fixed; isAgent: boolean }) {
  const { when, only, tells, aDay } = draft;
  const isAlert = ofAlerts(when);
  const go = useGo();
  const names = choices.channels.map(({ name }) => name);
  const aboutOf = ({ only }: Draft) => (isAlert ? (choices.alerts.find(({ id }) => id === only.alert)?.name ?? only.alert ?? "All alerts") : (only.error ?? only.service ?? "All services"));
  const services = only.service && !choices.services.includes(only.service) ? [only.service, ...choices.services] : choices.services;
  /** One cell, and what its menu holds. What is not kept yet is marked. `wrong`: why it cannot be kept. */
  const cell = (label: string, value: string, was: string | undefined, menu: false | React.ReactNode, wrong?: string | false) => (menu ? <Menu trigger={<Cell label={label} value={wrong ? <span role="alert"><State tone="bad">{wrong}</State></span> : value} aria-invalid={Boolean(wrong) || undefined} data-moved={(was !== undefined && was !== value) || undefined} />}>{menu}</Menu> : <Cell label={label} value={value} isFixed />);
  return (
    <Asks tall>
      {cell("When", WHEN[when], saved && WHEN[saved.when], !fixed.rule && <MenuChoice label="When" options={WHENS} value={when} onChange={(to) => change({ ...draft, when: to, only: ofAlerts(to) === isAlert ? only : {} })} />)}
      {cell("Only", aboutOf(draft), saved && aboutOf(saved), !fixed.rule && (isAlert
        ? <MenuChoice label="Alert" options={[{ value: EVERY, label: "All alerts" }, ...choices.alerts.map(({ id, name }) => ({ value: id, label: name }))]} value={only.alert ?? EVERY} onChange={(to) => change({ ...draft, only: to === EVERY ? {} : { alert: to } })} />
        : <MenuChoice label="Service" options={[{ value: EVERY, label: "All services" }, ...services.map((value) => ({ value, label: value }))]} value={only.service ?? EVERY} onChange={(to) => change({ ...draft, only: { ...(only.over !== undefined && { over: only.over }), ...(to !== EVERY && { service: to }) } })} />))}
      {!isAlert && cell("Customers", overOf(only.over), saved && overOf(saved.only.over), !fixed.rule && <MenuChoice label="Customers" options={[{ value: ANY, label: "Any" }, ...withOwn(OVERS, only.over).map((n) => ({ value: String(n), label: overOf(n) }))]} value={only.over === undefined ? ANY : String(only.over)} onChange={(to) => { const { over: _, ...rest } = only; change({ ...draft, only: to === ANY ? rest : { ...rest, over: Number(to) } }); }} />)}
      {isAgent && cell("At most", perDay(aDay), saved && perDay(saved.aDay), !fixed.tells && <MenuChoice label="At most" options={withOwn(A_DAY, aDay).map((n) => ({ value: String(n), label: perDay(n) }))} value={String(aDay)} onChange={(to) => change({ ...draft, aDay: Number(to) })} />)}
      {cell("Then", thenOf(tells), saved && thenOf(saved.tells), !fixed.tells && (
        <>
          {!fixed.rule && choices.agents.length > 0 && <><MenuChoice label="Agents" options={choices.agents.map(({ name }) => ({ value: name, label: name }))} value={isAgent ? tells![0]! : null} onChange={(name) => change({ ...draft, tells: [name] })} /><MenuLine /></>}
          <MenuChoice label="Channels" options={[{ value: EVERY, label: "Everyone" }]} value={tells === null ? EVERY : null} onChange={() => change({ ...draft, tells: null })} />
          {choices.channels.map(({ name }) => <MenuCheck key={name} on={tells?.includes(name) ?? false} onChange={(on) => change({ ...draft, tells: tellsWith(tells, name, on, names) })}>{name}</MenuCheck>)}
          <MenuLine />
          <MenuItem icon="plus" onSelect={() => go("/alerts/triggers/connect")}>Connect an agent</MenuItem>
        </>
      ), asksWhom && "Choose someone")}
    </Asks>
  );
}

const SESSION = sessionColumns("one");
/** What it did for real, over what it would do. */
function Sessions({ rows }: { rows: SessionRow[] | number }) {
  const go = useGo();
  const [some, many] = typeof rows === "number" ? [undefined, rows] : [rows, rows.length];
  return <Block kind="agent" title="Sessions" actions={<span className={css.did}><b>{some ? count(many) : <Hole w={12} />}</b></span>}><Table fit label="Sessions" columns={SESSION} rows={some} most={some ? undefined : many} rowId={({ id }) => id} onOpen={some && ((id) => go(pageOf(some.find((one) => one.id === id)!)))} empty="" /></Block>;
}

const row = columnsOf<Held>();
/** Its columns before anything is known of it. */
const WAITS: Columns<Held> = [row.accessor("title", { header: "", meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } }), row.accessor("size", { header: "", meta: { width: "102px", align: "end", phone: "92px" } }), row.accessor("at", { header: "Date", meta: { width: "130px", align: "end", phone: "84px" } })];
const MOST = 40;
/** Each one of the month: those it would start on, then those left out, and why. */
function Starts({ rows, draft, agent, word }: { rows: Held[] | undefined; draft: Draft; /** Can be tried on one of them. */ agent: Agent | undefined; word: string }) {
  const go = useGo();
  const isAlert = ofAlerts(draft.when);
  // Of one alert, its name would be every row: when it fired is what tells them apart.
  const isOne = draft.only.alert !== undefined;
  const [trying, setTrying] = useState<Held | null>(null);
  const [most, setMost] = useState(MOST);
  const ask = useDo(askAgentFn);
  // Those that pass, then those left out, by what held them.
  const groupOf = useCallback(({ held }: Held) => (held ? HELD[held] : word), [word]);
  const inGroups = useMemo(() => rows?.toSorted((a, b) => Number(a.held !== null) - Number(b.held !== null)), [rows]);
  const heads = useMemo(() => {
    const all: Record<string, { count: number }> = {};
    for (const one of rows ?? []) (all[groupOf(one)] ??= { count: 0 }).count += 1;
    return all;
  }, [rows, groupOf]);
  const columns = useMemo<Columns<Held>>(() => [
    ...(isOne ? [row.accessor("at", { id: "fired", header: "Fired", cell: ({ getValue }) => <span className={css.lit}>{at(getValue(), "full")}</span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } })] : [row.accessor("title", { header: isAlert ? "Alert" : "Issue", cell: ({ getValue, row: { original } }) => <span className={original.held ? css.quiet : css.lit} title={getValue()}>{getValue()}</span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } })]),
    row.accessor("size", { header: isAlert ? "Minutes" : "Customers", cell: ({ getValue, row: { original } }) => <span className={original.held ? css.quiet : css.figure}>{count(getValue())}</span>, meta: { width: "102px", align: "end", phone: "92px" } }),
    ...(isOne ? [] : [row.accessor("at", { header: "Date", cell: ({ getValue }) => <span className={css.quiet}>{day(getValue())}</span>, meta: { width: "88px", align: "end", phone: false } })]),
    ...(agent && !isAlert ? [row.display({ id: "try", header: "", cell: ({ row: { original } }) => !original.held && <span className={css.try} onClick={(event) => event.stopPropagation()}><Button kind="quiet" aria-label={`Try it on ${original.title}`} onClick={() => setTrying(original)}>Try it</Button></span>, meta: { width: "92px", align: "end", phone: "76px" } })] : []),
  ], [agent, isAlert, isOne]);
  const more = (inGroups?.length ?? 0) - most;
  return (
    <Block kind={isAlert ? "bell" : "issue"} title={WOULD[word]!} footer={more > 0 ? <Button onClick={() => setMost(most + MOST)}>{`${Math.min(MOST, more)} more`}</Button> : undefined}>
      <Table fit snug label={word} columns={columns} rows={inGroups} most={most} group={rows?.some(({ held }) => held) ? groupOf : undefined} heads={heads} rowId={({ id }) => String(id)} onOpen={(id) => { const one = inGroups?.find((each) => String(each.id) === id); if (one) go(toOf({ is: isAlert ? "alert" : "issue", id: one.about }).to); }} empty={isAlert ? "No alert" : "No issue"} />
      {agent && <Confirm open={trying !== null} onOpenChange={(next) => { if (!next) { setTrying(null); ask.reset(); } }} title={`Start ${agent.name}?`} action="Start" keep="Cancel" working={ask.working} onConfirm={() => trying && ask.run({ issue: trying.about, agent: agent.id, trigger: { rights: draft.rights } }, () => go(toOf({ is: "issue", id: trying.about }).to))}>{ask.wrong || (trying?.title ?? "")}</Confirm>}
      {ask.again}
    </Block>
  );
}

const ASKS: { right: keyof Rights; label: string }[] = [{ right: "names", label: "Customer names" }, { right: "requeue", label: "Requeue jobs" }, { right: "edit", label: "Edit issues" }];
/** What its key opens, and for how long. To change something it still asks each time. */
function RightsOf({ draft, change, choices: { mayAsk, environment }, isFixed }: { draft: Draft; change: (draft: Draft) => void; choices: Choices; isFixed: boolean }) {
  const { rights } = draft;
  return (
    <Block kind="key" title="Rights" tag={!mayAsk && <Tag tone="quiet">Read only</Tag>}>
      <Lines label="Rights" snug>
        <Line name="Read" figure={environment} />
        {ASKS.map(({ right, label }) => <Line key={right} name={label} control={<Switch hideLabel on={rights[right] && (right === "names" || mayAsk)} disabled={isFixed || (right !== "names" && !mayAsk)} onChange={(on) => change({ ...draft, rights: { ...rights, [right]: on } })}>{label}</Switch>} />)}
        <Line name="Key" figure="2 h" />
      </Lines>
    </Block>
  );
}

/** Its steps. What stands before them is copied too. */
function Prompt({ text, own, id }: { text: string; /** Vigie sends it, so it can be changed here. */ own: boolean; id: string }) {
  return (
    <Block kind="message" title="Prompt" actions={own ? <ButtonLink render={<Go to="/alerts/triggers/connect" search={{ id }} />}>Edit</ButtonLink> : <CopyButton kind="quiet" text={text} />}>
      <div className={css.prompt}>{stepsOf(text).map((step) => <p key={step}>{step}</p>)}</div>
    </Block>
  );
}
