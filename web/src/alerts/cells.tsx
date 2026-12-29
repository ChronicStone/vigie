import { useState } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import { alertTargetsFn } from "@web/fns/alerts.ts";
import { useFn } from "@web/lib/api.ts";
import { figure } from "@web/lib/say.ts";
import { aboutAsked } from "../../../server/lib/asked.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { Asks, Cell, type Choices, Code, Field, Hole, Menu, MenuItem, Pad, Pick, Question, QuestionPart, Row, Segmented, Select, usePlan } from "../kit/index.ts";
import { type Choice, readOf } from "../question/ask.ts";
import { Second } from "../question/second.tsx";
import { type Around, useQuestion } from "../question/use.ts";
import { against, askIn, asking, at, choiceIn, facing, isUnder, type Limit, limitOf, limitSaid, SPREADS, spreadOf, type Than, THAN } from "./limit.ts";
import { NumberField } from "./number-field.tsx";
import { hostOf, isBeat, secondsOf, windowOf } from "./rule.ts";
import { type Then, thenIn, ThenLines } from "./then.tsx";
import { asksOf } from "./would-fire.ts";

type Change = (rule: AlertRule) => void;
type Editing = { rule: AlertRule; change: Change; line: number | null };

/** What Vigie looks at by itself and no question says: they are chosen where a question is. */
const OWN = { address: "An address", errors: "New errors", oldest: "Longest wait" } as const;
type Own = keyof typeof OWN;
const START: Record<Own, Pick<AlertRule, "when" | "above" | "unit" | "window">> = {
  address: { when: { source: "address", url: "https://", good: { within: 5000 } }, above: 2, unit: "min", window: "1m" },
  errors: { when: { source: "new-error" }, above: 0, window: "5m" },
  oldest: { when: { source: "oldest-due" }, above: 300, unit: "s", window: "5m" },
};
const ownOf = ({ when }: AlertRule): Own | null => (when.source === "address" ? "address" : when.source === "new-error" ? "errors" : when.source === "oldest-due" ? "oldest" : null);
const IS = "own:";

/** The one line that says what an alert is: a question, its limit, how long, and who hears of it. `rule`: undefined while it is not known. */
export function Cells({ isNew = false, rule, change, line, saved, name, metrics, more, around, onMeet, tells }: Omit<Editing, "rule"> & { /** It is being made. */ isNew?: boolean; rule: AlertRule | undefined; saved?: AlertPage; name: string; metrics: readonly Metric[] | undefined; more: boolean; around: Around; onMeet: (metric: Metric) => void; tells: Then }) {
  const isKnown = rule !== undefined && (metrics !== undefined || !askIn(rule));
  const choice = isKnown && metrics ? choiceIn(rule, metrics) : null;
  const own = rule ? ownOf(rule) : null;
  const ask = rule && askIn(rule);
  const read = ask && !choice && metrics ? readOf(ask, metrics) : undefined;
  const isMoved = saved !== undefined && rule !== undefined && limitSaid(rule, line) !== limitSaid(saved.asks ?? saved.rule, saved.line);
  const question = useQuestion({ choice, called: own ? OWN[own] : ask ? (read?.called ?? aboutAsked(ask).watches) : rule?.when.source === "log-count" ? "Logs" : name, metrics, more, around, whole: true, onMeet, onChange: (next) => rule && change(asking(rule, next, choice)) });
  const only = !isKnown ? undefined : read ? read.only : ask ? Object.values(question.only?.chosen ?? {}).join(", ") : saved?.only;
  const plan = usePlan<Plan>(isNew ? "the line of a new alert" : "the line of an alert", isKnown ? { cells: namesOf(rule), only: Math.min(LONGEST, only?.length ?? 0) } : undefined, FIRST);
  if (!isKnown) return <Asks tall>{plan.cells.map((label) => <Cell key={label} isFixed label={label} value={<span data-wait=""><Hole w={label === "Only" ? Math.max(HOLES.Only, LETTER * plan.only) : HOLES[label]} /></span>} />)}</Asks>;
  // What an address answered belongs to its alert: another thing to watch is another alert.
  const isStuck = saved?.rule.when.source === "address";
  const owns: Choices = { label: "Vigie looks by itself", items: (Object.keys(OWN) as Own[]).filter((id) => id !== "address" || !saved).map((id) => ({ id: `${IS}${id}`, label: OWN[id] })) };
  const take = (id: string) => (id.startsWith(IS) ? change({ ...(rule.notify !== undefined && { notify: rule.notify }), ...(rule.quiet && { quiet: rule.quiet }), ...START[id.slice(IS.length) as Own] }) : question.show.onChange(id));
  const show = { ...question.show, ...(own && { id: `${IS}${own}` }), groups: [...question.show.groups, owns], onChange: take };
  const tail = <><LimitCell rule={rule} change={change} line={line} choice={choice} isMoved={isMoved} /><ForCell rule={rule} change={change} /><ThenCell of={tells} /></>;
  if (ask && !read) return <Question layout="line" tall {...question} show={show} by={limitOf(rule) === "kept" || limitOf(rule) === "each" ? { ...question.by, id: undefined, parts: [] } : question.by} against={null}>{choice && <Second layout="line" {...{ choice, metrics, more, around, onMeet }} onChange={(next) => change(asking(rule, next, choice))} />}{tail}</Question>;
  const { when } = rule;
  const pick = isStuck ? <Cell isFixed label="Show" value={OWN.address} /> : <Pick label="Show" hint="Find" empty="None" value={show.label} groups={show.groups} chosen={new Set([show.id])} onChoose={take} onTyped={show.onTyped} />;
  if (read) return <Asks tall>{pick}<Cell isFixed mono={read.only !== undefined} label="Only" value={read.only ?? "All"} /><Cell isFixed label="Split by" value={read.by ?? "None"} />{tail}</Asks>;
  switch (when.source) {
    case "address":
      return <Asks tall>{pick}<AddressCell rule={rule} change={change} isFixed={saved?.address?.inCode} /><EveryCell rule={rule} change={change} isFixed={saved?.address?.inCode} /><ForCell rule={rule} change={change} /><ThenCell of={tells} /></Asks>;
    case "new-error":
      return <Asks tall>{pick}{tail}</Asks>;
    case "oldest-due":
      return <Asks tall>{pick}<QueueCell rule={rule} change={change} />{tail}</Asks>;
    case "log-count":
      return <Asks tall>{pick}<LinesCell rule={rule} change={change} />{tail}</Asks>;
    case "sql":
      return <Asks tall><QuestionPart label="Show" value="SQL"><Pad><Code lang="sql">{when.sql}</Code></Pad></QuestionPart>{tail}</Asks>;
    default:
      return <Asks tall><Cell isFixed label="Show" value={isBeat(rule) ? "A schedule" : (saved?.measure ?? name)} /><Cell isFixed mono label="Only" value={saved?.only ?? "All"} />{isBeat(rule) ? <Cell isFixed label="Limit" value="Late or failed" /> : <><LimitCell rule={rule} change={change} line={line} choice={null} isMoved={isMoved} />{when.source === "metric" && <ForCell rule={rule} change={change} />}</>}<ThenCell of={tells} /></Asks>;
  }
}
/** As wide as what is said there, with its chevron: the cells that wait break into the same lines. */
const HOLES = { Show: 136, Only: 48, Address: 128, Every: 56, "Split by": 56, With: 56, Limit: 80, For: 56, Then: 88 };
/** What it is narrowed to may be long. Past so many letters it has a line of its own. */
const [LETTER, LONGEST] = [8, 24];
type Name = keyof typeof HOLES;
const QUESTION: Name[] = ["Show", "Only", "Split by", "With", "Limit", "For", "Then"];
/** The cells of the line, in their order: the next wait has the same ones. */
function namesOf(rule: AlertRule): Name[] {
  const { source } = rule.when;
  if (source === "address") return ["Show", "Address", "Every", "For", "Then"];
  if (source === "new-error" || source === "sql") return ["Show", "Limit", "For", "Then"];
  if (source === "oldest-due" || source === "log-count" || (source === "metric" && !isBeat(rule))) return ["Show", "Only", "Limit", "For", "Then"];
  return askIn(rule) ? QUESTION : ["Show", "Only", "Limit", "Then"];
}
/** What the next wait keeps of it. `only`: how many letters that one has. */
type Plan = { cells: Name[]; only: number };
const FIRST: Plan = { cells: QUESTION, only: 0 };

// ── The limit ────────────────────────────────────────────────────────────────────────────────────────────────────────

const SIDES = [{ value: "over", label: "Over" }, { value: "under", label: "Under" }] as const;
const Side = ({ rule, change, line }: Editing) => <Row label="Fires"><Segmented label="Fires" options={SIDES} value={isUnder(rule) ? "under" : "over"} onChange={(side) => change(facing(rule, side === "under", line))} /></Row>;
/** Seconds of waiting are typed in minutes. */
const typedIn = (unit: string | undefined) => (unit === "s" ? { by: 60, unit: "min" } : { by: 1, unit });
const NONE = "";

type Limiting = Editing & { choice: Choice | null };
const LimitCell = ({ isMoved, ...editing }: Limiting & { isMoved: boolean }) => <QuestionPart label="Limit" isMoved={isMoved} value={limitSaid(editing.rule, editing.line)}><LimitRows {...editing} /></QuestionPart>;
function LimitRows({ rule, change, line, choice }: Limiting) {
  const { when } = rule;
  const kind: Limit = limitOf(rule);
  if (when.source === "budget") return <Row label="Keep"><NumberField label="Keep" hideLabel unit="%" value={when.keep} onChange={(keep) => keep < 100 && change(at(rule, keep))} /></Row>;
  if (kind === "usual") return <><Side rule={rule} change={change} line={line} /><Row label="How far"><Segmented label="How far" options={SPREADS} value={spreadOf(rule.sigma!).value} onChange={(next) => change({ ...rule, sigma: Number(next) * Math.sign(rule.sigma!) })} /></Row></>;
  const typed = typedIn(rule.unit);
  const than = when.source === "question" ? when.than : undefined;
  const value = rule.below ?? rule.above ?? line;
  const isPlain = when.source === "question" && kind === "value";
  return (
    <>
      {(when.source !== "late" && kind === "value") && <Side rule={rule} change={change} line={line} />}
      <Row label={kind === "each" ? "Over" : "Value"}><NumberField label="Value" hideLabel zero value={value === null ? null : Math.abs(value) / typed.by} unit={than ? "%" : typed.unit} onChange={(next) => change(at(rule, next * typed.by * (than && isUnder(rule) ? -1 : 1)))} /></Row>
      {kind === "each" && when.source === "question" && <Row label="In each"><Segmented label="In each" options={[{ value: "request", label: "Request" }, { value: "task", label: "Job" }]} value={when.ask.per!} onChange={(per) => change({ ...rule, when: { ...when, ask: { ...when.ask, per } } })} /></Row>}
      {isPlain && <Row label="Against"><Select label="Against" hideLabel options={[{ value: NONE, label: "None" }, ...Object.entries(THAN).map(([value, label]) => ({ value, label })), ...(typeof than === "object" ? [{ value: "others", label: "The others" }] : [])]} value={typeof than === "object" ? "others" : (than ?? NONE)} onChange={(next) => next !== "others" && change(against(rule, (next || undefined) as Extract<Than, string> | undefined, choice))} /></Row>}
      {isPlain && <Row label="At least"><NumberField label="At least" hideLabel whole zero value={when.atLeast ?? 0} unit="counted" onChange={(least) => { const { atLeast: _was, ...rest } = when; change({ ...rule, when: { ...rest, ...(least > 1 && { atLeast: least }) } }); }} /></Row>}
    </>
  );
}

// ── How long ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const [MINUTES, DAYS] = [[5, 10, 15, 30, 60, 120, 360, 1440], [1, 7, 14, 30, 90].map((days) => days * 1440)];
const [SOON, HOURS] = [[1, 2, 3, 5, 10, 15, 30], [60, 360, 1440]];
const said = (minutes: number) => figure(minutes, "min");
/** How long it must be so. For a share, how long it is kept over. For an address, how long it may fail. */
function ForCell({ rule, change }: Pick<Editing, "rule" | "change">) {
  const { when } = rule;
  const isAddress = when.source === "address";
  const now = isAddress ? (rule.above ?? 2) : secondsOf(rule.for ?? rule.window) / 60;
  const all = isAddress ? SOON : when.source === "budget" ? DAYS : limitOf(rule) === "each" ? HOURS : MINUTES;
  const set = (minutes: number) => change(isAddress ? { ...rule, above: minutes } : rule.for ? { ...rule, for: windowOf(minutes) } : { ...rule, window: windowOf(minutes) });
  return (
    <Menu trigger={<Cell label="For" value={said(now)} />}>
      {[...new Set([...all, now])].toSorted((a, b) => a - b).map((minutes) => <MenuItem key={minutes} icon={minutes === now ? "check" : undefined} onSelect={() => set(minutes)}>{said(minutes)}</MenuItem>)}
    </Menu>
  );
}

const ThenCell = ({ of }: { of: Then }) => <QuestionPart label="Then" value={thenIn(of) ?? <span data-wait=""><Hole w={88} /></span>}><ThenLines of={of} /></QuestionPart>;

// ── What no question says ────────────────────────────────────────────────────────────────────────────────────────────

type Part = Pick<Editing, "rule" | "change"> & { isFixed?: boolean };
function AddressCell({ rule, change, isFixed }: Part) {
  const [left, setLeft] = useState(false);
  if (rule.when.source !== "address") return null;
  const { when } = rule;
  const host = hostOf(when.url);
  if (isFixed) return <Cell isFixed mono label="Address" value={host} />;
  return <QuestionPart label="Address" value={host || "https://"}><Pad><Field label="Address" hideLabel mono autoFocus value={when.url} placeholder="https://" error={left && !host ? "Write it with https://" : undefined} onBlur={() => setLeft(true)} onValueChange={(url: string) => change({ ...rule, when: { ...when, url: url.trim() } })} /></Pad></QuestionPart>;
}
function EveryCell({ rule, change, isFixed }: Part) {
  if (rule.when.source !== "address") return null;
  const { every = 1, ...when } = rule.when;
  if (isFixed) return <Cell isFixed label="Every" value={said(every)} />;
  return <Menu trigger={<Cell label="Every" value={said(every)} />}>{[...new Set([1, 5, 10, 30, 60, every])].toSorted((a, b) => a - b).map((minutes) => <MenuItem key={minutes} icon={minutes === every ? "check" : undefined} onSelect={() => change({ ...rule, when: { ...when, ...(minutes > 1 && { every: minutes }) } })}>{said(minutes)}</MenuItem>)}</Menu>;
}
const ALL = "all";
function QueueCell({ rule, change }: Part) {
  const queues = useFn(alertTargetsFn, undefined, { staleTime: 60_000 }).data?.queues ?? [];
  if (rule.when.source !== "oldest-due") return null;
  const { kind } = rule.when;
  return <Pick label="Only" hint="Find" empty="None" mono={kind !== undefined} value={kind ?? "All"} groups={[{ label: "", items: [{ id: ALL, label: "All" }, ...queues.map((id) => ({ id, label: id, mono: true }))] }]} chosen={new Set([kind ?? ALL])} onChoose={(id) => change({ ...rule, when: { source: "oldest-due", ...(id !== ALL && { kind: id }) } })} />;
}
/** Which lines, as the logs page searches them. */
function LinesCell({ rule, change }: Part) {
  const [text, setText] = useState<string | null>(null);
  if (rule.when.source !== "log-count") return null;
  const { when } = rule;
  const asked = asksOf(when);
  const level = when.level?.replaceAll(",", ", ");
  const keep = () => { if (text !== null) change({ ...rule, when: { source: "log-count", where: {}, ...(text.trim() && { search: text.trim() }), ...(when.level && { level: when.level }) } }); setText(null); };
  return <QuestionPart label="Only" value={[level, asked].filter(Boolean).join(", ") || "All"}><Pad><form onSubmit={(event) => { event.preventDefault(); keep(); }}><Field label="Lines that say" mono autoFocus placeholder="reason=RATE_LIMITED" value={text ?? asked} onValueChange={(next: string) => setText(next)} onBlur={keep} /></form></Pad></QuestionPart>;
}
