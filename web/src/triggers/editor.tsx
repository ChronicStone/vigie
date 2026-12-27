import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import type { triggerChoices } from "@server/api/triggers.ts";
import type { Only, Rights, Trigger } from "@server/triggers/model.ts";
import { askAgentFn, triggerPastFn } from "@web/fns/triggers.ts";
import { errorStatus } from "@web/lib/api.ts";
import { heldInPast } from "../../../server/triggers/limits.ts";
import { Block, Button, ButtonLink, columnsOf, Confirm, CopyButton, Empty, Failed, Hole, MenuCheck, MenuChoice, MenuItem, MenuLine, Sheet, Split, Switch, Table, Tag, usePlan, type Columns } from "../kit/index.ts";
import { useDo } from "../settings/again.tsx";
import { date } from "../settings/words.ts";
import { Go, useGo } from "../shell/go.tsx";
import { Cell, Cells, CellWait } from "./cells.tsx";
import { PastBars, type Held } from "./past.tsx";
import css from "./triggers.module.css";
import { kindOf, ofAlerts, thenOf, WHEN } from "./words.ts";

export type Choices = ReturnType<typeof triggerChoices>;
export type Draft = { when: Trigger["when"]; only: Only; tells: string[] | null; aDay: number; rights: Rights };
/** What of it is decided elsewhere: an alert says what it is about, a file says everything. */
export type Fixed = { rule?: boolean; tells?: boolean };

const WHENS = (Object.keys(WHEN) as Trigger["when"][]).map((value) => ({ value, label: WHEN[value] }));
const EVERY = "*";
const ANY = "any";
const OVERS = [1, 5, 10, 20, 50, 100];
const A_DAY = [1, 2, 3, 5, 10];
const overOf = (over: number | undefined) => (over === undefined ? "Any" : `Over ${over.toLocaleString("en-GB")}`);
/** A number that is not in the list is still the one that is chosen. */
const withOwn = (list: readonly number[], own: number | undefined) => (own === undefined || list.includes(own) ? list : [...list, own].toSorted((a, b) => a - b));

export const agentOf = ({ tells }: Pick<Draft, "tells">, { agents }: Choices) => agents.find(({ name }) => tells?.includes(name));

const stepsOf = (text: string) => { const steps = text.split("\n").filter((line) => /^\d+\. /.test(line)); return steps.length ? steps : [text]; };

/** What stands on the page of a trigger, for its next wait. */
interface Plan { cells: string[]; title: string; word: string; /** Its agent gets this many steps. */ steps: number; /** Something would have started it. */ some: boolean }
const FIRST: Plan = { cells: ["When", "Only", "Customers", "Then"], title: "Last 30 days", word: "Tells", steps: 0, some: true };
export function EditorWait({ of }: { of: "new" | "saved" }) {
  const { cells, title, word, steps, some } = usePlan(`trigger ${of}`, undefined, FIRST);
  return (
    <>
      <Cells label="Trigger">{cells.map((label) => <CellWait key={label} label={label} />)}</Cells>
      <Split label="What its agent gets" rail={steps ? <RailWait steps={steps} /> : null}>
        <Sheet><Block span={12} kind="bell" title={title}>{some ? <><PastBars of={undefined} from={0} to={1} over={undefined} unit="customers" /><Table fit label={word} columns={WAITS} rows={undefined} rowId={({ id }) => String(id)} empty="" /></> : <Empty kind="bell">{"\u00a0"}</Empty>}</Block></Sheet>
      </Split>
    </>
  );
}
const RailWait = ({ steps }: { steps: number }) => (
  <>
    <Block kind="key" title="Rights"><ul className={css.rights}>{["Read", ...ASKS.map(({ label }) => label), "Key"].map((name) => <Line key={name} name={name}><Hole w={28} /></Line>)}</ul></Block>
    <Block kind="message" title="Prompt" actions={<Hole w={48} as="control" />}><div className={css.prompt}>{Array.from({ length: steps }, (_, i) => <p key={i}><Hole w={`${88 - ((i * 17) % 40)}%`} /></p>)}</div></Block>
  </>
);

/** One trigger, saved or not: when, only and then, what it would have done, and what its agent gets. */
export function Editor({ draft, change, choices, fixed = {}, mayStart, as }: { /** Which wait it leaves its plan to. */ as: "new" | "saved"; draft: Draft; change: (draft: Draft) => void; choices: Choices; fixed?: Fixed; /** Whoever looks may start an agent. */ mayStart: boolean }) {
  const { when, only, aDay } = draft;
  const agent = agentOf(draft, choices);
  const isAlert = ofAlerts(when);
  const { over, ...about } = only;
  const asked = useQuery({ queryKey: ["trigger-past", when, about], queryFn: () => triggerPastFn({ data: { when, only: about } }), placeholderData: keepPreviousData, staleTime: 60_000 });
  const past = asked.data;
  const all = useMemo(() => (past ? heldInPast(past.events, { over, limits: agent ? { aDay } : null }) : undefined), [past, over, agent, aDay]);
  const starts = useMemo(() => all?.filter(({ held }) => !held).toReversed(), [all]);
  const move = (next: number | undefined) => change({ ...draft, only: { ...about, ...(next !== undefined && { over: next }) } });
  const things = all && `${all.length.toLocaleString("en-GB")}${past?.isCut ? "+" : ""} ${isAlert ? (all.length === 1 ? "alert" : "alerts") : all.length === 1 ? "issue" : "issues"}`;
  const title = past && past.since > past.from + 86_400_000 ? `Since ${date(past.since)}` : "Last 30 days";
  const word = agent ? "Starts" : "Tells";
  usePlan<Plan>(`trigger ${as}`, all && { cells: ["When", "Only", ...(isAlert ? [] : ["Customers"]), ...(agent ? ["At most"] : []), "Then"], title, word, steps: agent ? stepsOf(agent.prompt).length : 0, some: all.length > 0 }, FIRST);
  return (
    <>
      <RuleCells draft={draft} change={change} choices={choices} fixed={fixed} isAgent={agent !== undefined} />
      <Split label="What its agent gets" rail={agent ? <><RightsOf draft={draft} change={change} choices={choices} isFixed={!mayStart} /><Prompt text={agent.prompt} own={agent.kind === "agent"} id={agent.id} /></> : null}>
        <Sheet>
          <Block span={12} kind={kindOf(when)} title={title} meta={things} actions={all && starts && all.length > 0 && <Legend starts={starts.length} held={all.length - starts.length} word={word} />}>
            {asked.error && !past ? <Failed title={errorStatus(asked.error) === 403 ? "Not allowed" : "Vigie does not answer"} onRetry={() => void asked.refetch()} working={asked.isFetching} /> : all?.length === 0 ? <Empty kind={kindOf(when)}>{isAlert ? "No alert" : "No issue"}</Empty> : <PastBars of={all} from={past?.from ?? 0} to={past?.to ?? 1} over={over} unit={isAlert ? "minutes" : "customers"} onOver={isAlert || fixed.rule || !past ? undefined : move} />}
            {!(asked.error && !past) && all?.length !== 0 && <Starts rows={starts} draft={draft} agent={agent && mayStart ? agent : undefined} word={word} />}
          </Block>
        </Sheet>
      </Split>
    </>
  );
}

function RuleCells({ draft, change, choices, fixed, isAgent }: { draft: Draft; change: (draft: Draft) => void; choices: Choices; fixed: Fixed; isAgent: boolean }) {
  const { when, only, tells, aDay } = draft;
  const isAlert = ofAlerts(when);
  const go = useGo();
  const about = isAlert ? (choices.alerts.find(({ id }) => id === only.alert)?.name ?? only.alert ?? "All alerts") : (only.error ?? only.service ?? "All services");
  const people = tells?.filter((name) => choices.channels.includes(name)) ?? [];
  // Another agent, or people: nothing of the choice before stays with it.
  const tell = (name: string, on: boolean) => { const next = on ? [...people, name] : people.filter((one) => one !== name); change({ ...draft, tells: next.length ? next : null }); };
  const services = only.service && !choices.services.includes(only.service) ? [only.service, ...choices.services] : choices.services;
  return (
    <Cells label="Trigger">
      <Cell label="When" value={WHEN[when]}>{!fixed.rule && <MenuChoice label="When" options={WHENS} value={when} onChange={(next) => change({ ...draft, when: next, only: ofAlerts(next) === isAlert ? only : {} })} />}</Cell>
      <Cell label="Only" value={about}>
        {!fixed.rule && (isAlert
          ? <MenuChoice label="Alert" options={[{ value: EVERY, label: "All alerts" }, ...choices.alerts.map(({ id, name }) => ({ value: id, label: name }))]} value={only.alert ?? EVERY} onChange={(next) => change({ ...draft, only: next === EVERY ? {} : { alert: next } })} />
          : <MenuChoice label="Service" options={[{ value: EVERY, label: "All services" }, ...services.map((value) => ({ value, label: value }))]} value={only.service ?? EVERY} onChange={(next) => change({ ...draft, only: { ...(only.over !== undefined && { over: only.over }), ...(next !== EVERY && { service: next }) } })} />)}
      </Cell>
      {!isAlert && <Cell label="Customers" value={overOf(only.over)}>{!fixed.rule && <MenuChoice label="Customers" options={[{ value: ANY, label: "Any" }, ...withOwn(OVERS, only.over).map((n) => ({ value: String(n), label: overOf(n) }))]} value={only.over === undefined ? ANY : String(only.over)} onChange={(next) => { const { over: _, ...rest } = only; change({ ...draft, only: next === ANY ? rest : { ...rest, over: Number(next) } }); }} />}</Cell>}
      {isAgent && <Cell label="At most" value={`${aDay} a day`}>{!fixed.tells && <MenuChoice label="At most" options={withOwn(A_DAY, aDay).map((n) => ({ value: String(n), label: `${n} a day` }))} value={String(aDay)} onChange={(next) => change({ ...draft, aDay: Number(next) })} />}</Cell>}
      <Cell label="Then" value={thenOf(tells)}>
        {!fixed.tells && (
          <>
            {!fixed.rule && choices.agents.length > 0 && <><MenuChoice label="Agents" options={choices.agents.map(({ name }) => ({ value: name, label: name }))} value={isAgent ? tells![0]! : null} onChange={(name) => change({ ...draft, tells: [name] })} /><MenuLine /></>}
            <MenuChoice label="Channels" options={[{ value: EVERY, label: "Everyone" }]} value={tells === null ? EVERY : null} onChange={() => change({ ...draft, tells: null })} />
            {choices.channels.map((name) => <MenuCheck key={name} on={people.includes(name)} onChange={(on) => tell(name, on)}>{name}</MenuCheck>)}
            <MenuLine />
            <MenuItem icon="plus" onSelect={() => go("/alerts/triggers/connect")}>Connect an agent</MenuItem>
          </>
        )}
      </Cell>
    </Cells>
  );
}

const Legend = ({ starts, held, word }: { starts: number; held: number; word: string }) => (
  <span className={css.legend}><i />{word}<b>{starts.toLocaleString("en-GB")}</b><span><i data-held="" />Left out<b>{held.toLocaleString("en-GB")}</b></span></span>
);

const row = columnsOf<Held>();
/** Its columns before anything is known of it. */
const WAITS: Columns<Held> = [row.accessor("title", { header: "", meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } }), row.accessor("size", { header: "", meta: { width: "102px", align: "end", phone: "92px" } }), row.accessor("at", { header: "Date", meta: { width: "130px", align: "end", phone: "84px" } })];
const MOST = 40;
function Starts({ rows, draft, agent, word }: { rows: Held[] | undefined; draft: Draft; /** Can be tried on one of them. */ agent: Choices["agents"][number] | undefined; word: string }) {
  const go = useGo();
  const isAlert = ofAlerts(draft.when);
  const [trying, setTrying] = useState<Held | null>(null);
  const [most, setMost] = useState(MOST);
  const ask = useDo(askAgentFn);
  const columns = useMemo<Columns<Held>>(() => [
    row.accessor("title", { header: word, cell: ({ getValue }) => <span className={css.lit} title={getValue()}>{getValue()}</span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)" } }),
    row.accessor("size", { header: isAlert ? "Minutes" : "Customers", cell: ({ getValue }) => <b className={css.figure}>{getValue().toLocaleString("en-GB")}</b>, meta: { width: "102px", align: "end", phone: "92px" } }),
    row.accessor("at", { header: "Date", cell: ({ getValue }) => <span className={css.quiet}>{date(getValue())}</span>, meta: { width: agent ? "130px" : "104px", align: "end", phone: agent ? false : "84px" } }),
    ...(agent && !isAlert ? [row.display({ id: "try", header: "", cell: ({ row: { original } }) => <span className={css.try} onClick={(event) => event.stopPropagation()}><Button kind="quiet" aria-label={`Try it on ${original.title}`} onClick={() => setTrying(original)}>Try it</Button></span>, meta: { width: "148px", align: "end", phone: "70px" } })] : []),
  ], [agent, isAlert, word]);
  return (
    <>
      <Table fit label={word} columns={columns} rows={rows} most={most} rowId={({ id }) => String(id)} onOpen={(id) => { const one = rows?.find((each) => String(each.id) === id); if (one) go(isAlert ? `/alerts/${encodeURIComponent(one.about)}` : `/issues/${one.about}`); }} empty={isAlert ? "No alert" : "No issue"} />
      {(rows?.length ?? 0) > most && <div className={css.more}><Button onClick={() => setMost(most + MOST)}>{`${Math.min(MOST, rows!.length - most)} more`}</Button></div>}
      {agent && <Confirm open={trying !== null} onOpenChange={(next) => { if (!next) { setTrying(null); ask.reset(); } }} title={`Start ${agent.name}?`} action="Start" keep="Cancel" working={ask.working} onConfirm={() => trying && ask.run({ issue: trying.about, agent: agent.id, trigger: { rights: draft.rights } }, () => go(`/issues/${trying.about}`))}>{ask.wrong || (trying?.title ?? "")}</Confirm>}
      {ask.again}
    </>
  );
}

const ASKS: { right: keyof Rights; label: string }[] = [{ right: "names", label: "Customer names" }, { right: "requeue", label: "Requeue jobs" }, { right: "edit", label: "Edit issues" }];
const Line = ({ name, children }: { name: string; children: ReactNode }) => <li><b>{name}</b><span>{children}</span></li>;
/** What its key opens, and for how long. To change something it still asks each time. */
function RightsOf({ draft: { rights, ...draft }, change, choices: { mayAsk, environment }, isFixed }: { draft: Draft; change: (draft: Draft) => void; choices: Choices; isFixed: boolean }) {
  return (
    <Block kind="key" title="Rights" tag={!mayAsk && <Tag tone="quiet">Read only</Tag>}>
      <ul className={css.rights}>
        <Line name="Read">{environment}</Line>
        {ASKS.map(({ right, label }) => <li key={right}><Switch on={rights[right] && (right === "names" || mayAsk)} disabled={isFixed || (right !== "names" && !mayAsk)} onChange={(on) => change({ ...draft, rights: { ...rights, [right]: on } })}>{label}</Switch></li>)}
        <Line name="Key">2 h</Line>
      </ul>
    </Block>
  );
}

/** Its steps. What stands before them is copied too. */
function Prompt({ text, own, id }: { text: string; /** Vigie sends it, so it can be changed here. */ own: boolean; id: string }) {
  return (
    <Block kind="message" title="Prompt" actions={own ? <ButtonLink kind="quiet" render={<Go to="/alerts/triggers/connect" search={{ id }} />}>Edit</ButtonLink> : <CopyButton kind="quiet" text={text} />}>
      <div className={css.prompt}>{stepsOf(text).map((step) => <p key={step}>{step}</p>)}</div>
    </Block>
  );
}
