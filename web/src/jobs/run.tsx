import { useState, type ReactNode } from "react";
import type { RunFile } from "@server/api/run-file.ts";
import { runFileFn } from "@web/fns/jobs.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { usePresent } from "@web/lib/scope.ts";
import { toOf, whoIs } from "@web/lib/subject.ts";
import { Answer, Block, type BlockProps, ButtonLink, Code, Figures, Hole, IconButton, Ident, Line, Lines, Menu, MenuItem, Named, Pad, Stack, Tag, usePlan, Within } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { useWithin } from "@web/lib/known.ts";
import { Team } from "../shell/team.tsx";
import { RunButton, RunWhy, useMay, type Verb } from "../shell/act.tsx";
import { figuresOf } from "./figures.ts";
import { lastTry } from "./stands.ts";
import { StepsBlock, Tried } from "./tries.tsx";
import { isOver } from "./words.ts";
import css from "./run.module.css";

/** Without an id nothing is asked, and it waits. */
export const useRun = (id: string | undefined, /** The trace of one of its tries, for a job whose runs all have this id. */ at?: string) => {
  const { env, to } = usePresent();
  return useFn(runFileFn, { env, id: id ?? "", to, ...(at && { at }) }, { enabled: id !== undefined, moves: ["at"] });
};

/** It waits for a provider that still refuses most of what it is asked. */
const refused = ({ state, lane }: RunFile) => (state === "WAITING" && lane?.kind === "provider" && lane.bad ? lane.name : "");
export const isWrong = (run: RunFile) => run.state === "HELD" || run.state === "FAILED" || refused(run) !== "";
export const nameOfRun = ({ about, id }: { about: string; id: string }) => about || id;

/** One word for where it stands. A run that went well carries none. `whole`: its page says by whom and since when in its figures. */
export function RunState({ run, whole = false }: { run: RunFile; whole?: boolean }) {
  const last = lastTry(run);
  const within = useWithin({ job: run.kind });
  const slow = within > 0 && last !== undefined && (last.ended || run.now) - last.start > within;
  if (run.held) return <Tag>{whole ? "Blocked" : `Blocked ${say.since(run.held.since, run.now)}`}</Tag>;
  const failed = run.unsure ? "Failed" : "Gave up";
  if (run.state === "FAILED") return <Tag>{whole && run.rounds.length ? failed : `${failed} ${say.clock(last!.ended)}`}</Tag>;
  if (run.state === "REFUSED") return <Tag tone="warn">{whole ? "Refused" : `Refused ${say.clock(last!.ended)}`}</Tag>;
  if (run.state === "RUNNING") return <Tag tone={slow ? "bad" : "quiet"}>{slow ? `Slow, ${say.since(last!.start, run.now)} so far` : `Running ${say.since(last!.start, run.now)}`}</Tag>;
  if (run.state === "SKIPPED") return <Tag tone="quiet">Nothing to do</Tag>;
  if (run.state === "CANCELLED") return <Tag tone="quiet">Cancelled</Tag>;
  if (run.state === "DONE") return slow ? <Tag tone="quiet">Slow</Tag> : null;
  if (refused(run)) return <Tag>Refused</Tag>;
  if (last?.retryAt) return <Tag tone="quiet">{last.retryAt > run.now ? `${last.type === "WAIT" ? "Planned" : "Next try"} ${say.at(last.retryAt, "full")}` : "Next try soon"}</Tag>;
  return run.recorded && run.recorded.later > run.now ? <Tag tone="quiet">{`Planned ${say.at(run.recorded.later, "full")}`}</Tag> : <Tag tone="quiet">Waiting</Tag>;
}

/** What can be asked about a run that stands there. The one that solves it is the last. */
const verbsOf = (run: RunFile): Verb[] => (run.state === "RUNNING" ? [] : run.state === "FAILED" ? ["ignore", "requeue"] : run.state === "HELD" ? ["cancel", "requeue"] : isOver(run) ? ["requeue"] : ["cancel", "run-now"]);
const wordOf = (verb: Verb, { state }: RunFile) => (verb === "ignore" ? "Dismiss" : verb === "cancel" ? "Cancel" : verb === "run-now" ? "Run now" : state === "HELD" ? "Hand over" : state === "FAILED" ? "Retry" : "Run again");
/** What the app can be asked to do about it, and a place for as many buttons as the last run had until that is known. The one that solves it is the last of a header, and the `first` of a block. */
export function RunActs({ run, first = false, beside }: { run?: RunFile; first?: boolean; /** What else is done from there, before the last of them. */ beside?: ReactNode }) {
  const verbs = useMay(run ? verbsOf(run) : [], run && { job: run.kind, stands: run.stands });
  const places = usePlan("acts on a run", verbs?.length, 1);
  if (!verbs) return <>{beside}{Array.from({ length: places }, (_, nth) => <Hole key={nth} w={84} as="control" />)}</>;
  if (!run) return beside;
  const buttons = (first ? verbs.toReversed() : verbs).map((verb) => <RunButton key={verb} {...askOf(run, verb)} kind={(standsStill(run) && verb === "requeue") || verb === "run-now" ? "primary" : undefined}>{wordOf(verb, run)}</RunButton>);
  return <>{buttons.slice(0, -1)}{beside}{buttons.at(-1)}</>;
}
const standsStill = ({ state }: RunFile) => state === "HELD" || state === "FAILED";
const askOf = (run: RunFile, verb: Verb) => ({ id: run.id, about: nameOfRun(run), verb, on: { job: run.kind, stands: run.stands }, again: !standsStill(run) && verb === "requeue" });

/** The same in the header of a block that is about more than its run: the one that solves it, and the others in the menu of the block. Where the app allows none, the way to its page. */
export function useRunHead({ id, run, acts, calm }: { /** Undefined when it has no run. */ id: string | undefined; run?: RunFile; /** Something is wrong with it. */ acts: boolean; /** Another one on the page comes before it: its button is not white. */ calm?: boolean }): Pick<BlockProps, "actions" | "more"> {
  const open = useOpen();
  const [asked, setAsked] = useState<Verb>();
  const verbs = useMay(run && acts ? verbsOf(run) : [], run && { job: run.kind, stands: run.stands });
  if (id === undefined) return {};
  if (!id || (acts && !verbs)) return { actions: <Hole w={84} as="control" /> };
  const main = run && verbs?.at(-1);
  if (!verbs || !main) return { actions: <ButtonLink render={<Go {...toOf({ is: "run", id })} />}>Open run</ButtonLink> };
  return {
    actions: <><RunButton {...askOf(run, main)} kind={standsStill(run) && !calm && main === "requeue" ? "primary" : undefined}>{wordOf(main, run)}</RunButton>{asked && <RunWhy {...askOf(run, asked)} says={wordOf(asked, run)} onClose={() => setAsked(undefined)} />}</>,
    more: <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More for ${nameOfRun(run)}`} />}><MenuItem onSelect={() => open({ is: "run", id })}>Open run</MenuItem>{verbs.slice(0, -1).map((verb) => <MenuItem key={verb} onSelect={() => setAsked(verb)}>{wordOf(verb, run)}</MenuItem>)}</Menu>,
  };
}

/** Its two first figures, then who is in its way, and its tries once there are several. */
function Opening({ run }: { run: RunFile }) {
  const within = useWithin({ job: run.kind });
  const { lines, tries } = planOf(run);
  const by = run.waitsFor ?? (run.held?.by ? { kind: "worker" as const, name: run.held.by, why: "silent", since: run.held.since } : null);
  return (
    <>
      <Figures label="This run" figures={figuresOf(run, within).slice(0, 2)} />
      {lines && by && <Lines label="In its way"><Line bad name={<Named kind={by.kind} bad>{by.name}</Named>} note={by.why} figure={say.since(by.since, run.now)} to={whoIs(by)!} /></Lines>}
      {tries && <Within title="Tries" meta={say.count(run.tries.length)}><Tried run={run} few={FEW} /></Within>}
    </>
  );
}
const OpeningWaits = ({ plan: { lines, tries } }: { plan: Plan }) => <><Figures waiting label="This run" figures={[{ id: "0", label: "" }, { id: "1", label: "", note: true }]} />{lines && <Lines label="In its way" waiting={1} />}{tries && <Within title="Tries"><Tried /></Within>}</>;

/** The way back to what the rail showed before. Where it comes over the page it has a cross of its own. */
const Back = ({ onClose }: { onClose?: () => void }) => (useSlim() || !onClose ? null : <IconButton kind="quiet" icon="close" label="Back to the queue" onClick={onClose} />);

/** What the rail of a run is made of: how it opens, and how long its texts are. */
type Plan = { /** Somebody is in its way. */ lines: boolean; tries: boolean; steps: boolean; error: number; asked: number; result: number };
const FIRST: Plan = { lines: false, tries: false, steps: true, error: 0, asked: 3, result: 0 };
/** One that did not start did nothing yet, and somebody is in its way. */
const HELD: Plan = { ...FIRST, lines: true, steps: false };
/** As many tries as a rail shows. */
const FEW = 4;
/** How many lines it takes where so many letters stand on one. */
export const linesOf = (text: string, wide = Infinity) => (text ? text.replace(/\n+$/, "").split("\n").reduce((all, line) => all + Math.max(1, Math.ceil(line.length / wide)), 0) : 0);
/** What it says goes on under itself. Its frames are cut to one line each. */
export const linesOfError = (run: RunFile, narrow = false) => { const [says = "", ...frames] = (errorOf(run)?.text ?? "").replace(/\n+$/, "").split("\n"); return says ? linesOf(says, narrow ? 43 : 48) + frames.length : 0; };
const planOf = (run: RunFile): Plan => {
  const { asked, result } = textsOf(run);
  return { lines: Boolean(run.waitsFor || run.held?.by), tries: run.tries.length > 1 && !run.putOff, steps: Boolean(run.steps[run.tries.at(-1)?.trace ?? ""]), error: linesOfError(run), asked: linesOf(asked), result: linesOf(result) };
};

/** One run beside its list: enough to judge it, and the way in. Until its id is known it waits. */
export function RunRail({ id, trace, isHeld, onClose, nth }: { id?: string; /** Its list holds what did not start. */ isHeld?: boolean; /** Which run of that id, when there are several. */ trace?: string; onClose?: () => void; /** One of several that are stuck, on the page of whom they belong to: only the first has the white button, and what it was asked is on its page. */ nth?: number }) {
  const asked = useRun(id, trace);
  return <Answer of={asked} waiting={<Rail {...{ isHeld, onClose, nth }} />}>{(run) => <Rail {...{ run, trace, isHeld, onClose, nth }} />}</Answer>;
}

function Rail({ run, trace, isHeld, onClose, nth }: { run?: RunFile; trace?: string; isHeld?: boolean; onClose?: () => void; nth?: number }) {
  const plan = usePlan(nth !== undefined ? `a run of a customer, ${nth}` : isHeld ? "a held run beside its list" : "a run beside its list", run && planOf(run), isHeld ? HELD : FIRST);
  const page = run && <Go {...toOf({ is: "run", id: run.id, trace })} />;
  const head = useRunHead({ id: run?.id ?? "", run, acts: true, calm: Boolean(nth) });
  return (
    <>
      <Block
        kind="run"
        tone={run && isWrong(run) ? "bad" : undefined}
        title={!run ? <Hole w={120} /> : run.said ? run.about : <Ident>{nameOfRun(run)}</Ident>}
        tag={run && <><RunState run={run} /><Team job={run.kind} /></>}
        link={page}
        {...(nth !== undefined && head)}
        {...(nth === undefined && { actions: <Back onClose={onClose} />, ruled: true, footer: <><RunActs run={run} first /><span className={css.end}>{page ? <ButtonLink render={page}>Open run</ButtonLink> : <Hole w={84} as="control" />}</span></> })}
      >
        {run ? <Opening run={run} /> : <OpeningWaits plan={plan} />}
      </Block>
      {run ? <RunError run={run} /> : plan.error > 0 && <RunError waiting={plan.error} />}
      {nth === undefined && plan.steps && <StepsBlock run={run} trace={run?.tries.at(-1)?.trace ?? ""} title="What it did" />}
      {nth === undefined && (run ? <Asked run={run} /> : <Asked waiting={plan} />)}
    </>
  );
}

/** The last thing that went wrong with it, while that still says something. */
function errorOf(run: RunFile) {
  const told = lastTry(run);
  if (run.state === "REFUSED") return undefined;
  const last = told?.failed ? told : run.tries.findLast(({ failed }) => failed);
  return !last || run.state === "DONE" ? undefined : { issue: last.issue, text: last.stack || `${last.code || "Error"}: ${last.message}` };
}
/** `waiting`: how many lines are to come. */
export function RunError({ run, waiting = 0 }: { run: RunFile; waiting?: undefined } | { run?: undefined; waiting: number }) {
  if (!run) return <Block kind="issue" title="Error"><Code lang="text" waiting={waiting} /></Block>;
  if (run.state === "REFUSED") {
    const { code, message } = lastTry(run)!;
    return <Block kind="issue" title="Refused"><Lines label="Why it was refused"><Line name={code ? <Ident>{code}</Ident> : message || "No reason was given"} note={code && message !== code ? message : undefined} /></Lines></Block>;
  }
  const error = errorOf(run);
  if (!error) return null;
  return (
    <Block kind="issue" tone={isWrong(run) ? "bad" : undefined} title="Error" actions={error.issue && <ButtonLink render={<Go {...toOf({ is: "issue", id: error.issue })} />}>Open issue</ButtonLink>}>
      <Stack>{error.text}</Stack>
    </Block>
  );
}

/** What says nothing is not shown. */
const isNothing = (text: string) => /^\s*(\{\s*\}|\[\s*\]|null)?\s*$/.test(text);
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };
const number = (value: string) => (/^-?\d{1,15}(\.\d+)?$/.test(value) ? Number(value) : value);
const factsOf = (facts: Record<string, string>) => JSON.stringify(Object.fromEntries(Object.entries(facts).map(([name, value]) => [name, number(value)])), null, 2);
/** What it was given and what it gave back, as they are read. */
export const textsOf = ({ asked: { payload, facts, result } }: RunFile) => ({ asked: !isNothing(payload) ? pretty(payload) : Object.keys(facts).length ? factsOf(facts) : "", result: !isNothing(result) ? pretty(result) : "" });
export function Asked({ run, waiting, meta }: { run: RunFile; waiting?: undefined; meta?: ReactNode } | { run?: undefined; /** How many lines are to come. */ waiting: { asked: number; result: number }; meta?: ReactNode }) {
  if (!run) return <>{waiting.asked > 0 && <Block fills={waiting.result === 0} kind="message" title="Asked" meta={meta || undefined}><Code lang="json" waiting={waiting.asked} /></Block>}{waiting.result > 0 && <Block fills kind="run" title="Result"><Code lang="json" waiting={waiting.result} /></Block>}</>;
  const { withheld } = run.asked;
  const { asked: text, result } = textsOf(run);
  return (
    <>
      {(text || withheld) && <Block fills={!result} kind="message" title="Asked" meta={meta}>{text && <Code lang="json">{text}</Code>}{withheld && <Pad>Its payload needs the right “Read rows of the application's database”</Pad>}</Block>}
      {result && <Block fills kind="run" title="Result"><Code lang="json">{result}</Code></Block>}
    </>
  );
}
