import { createFileRoute } from "@tanstack/react-router";
import type { RunFile } from "@server/api/run-file.ts";
import { useAddress } from "@web/lib/address.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { useWithin } from "@web/lib/known.ts";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { spoken } from "@web/lib/spoken.ts";
import { toOf } from "@web/lib/subject.ts";
import { Asked, isWrong, lastTry, linesOf, linesOfError, RunActs, RunError, RunState, textsOf, useRun } from "../jobs/run.tsx";
import { SameThing } from "../jobs/same.tsx";
import { LogsBlock, OthersBlock, othersOf, PutOffBlock, RoundsBlock, StepsBlock, TriesBlock, WaitsBlock } from "../jobs/tries.tsx";
import css from "../jobs/run.module.css";
import { endedAt, isOver } from "../jobs/words.ts";
import { Answer, Block, ButtonLink, Code, copyText, Figures, type Figure, type FigureToCome, Hole, Ident, MenuItem, Name, ObjectHeader, ThingMenu, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Screen } from "../kit/slot.tsx";
import { PageName } from "../shell/bar.tsx";
import { Team } from "../shell/team.tsx";

export const Route = createFileRoute("/_app/jobs/runs/$id")({ validateSearch: z.object({ /** The trace of one of its tries, for a job whose runs all have the same id. Without it, the last run. */ run: z.string().optional().catch(undefined), /** The trace of the try whose steps are shown. */ try: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: RunPage });

/** Which blocks stand on the page of a run, and how long its texts are. */
type Plan = { figures: FigureToCome[]; job: string; tag: boolean; /** It is about a thing of the app, which has a page. */ thing: boolean; waits: "" | "alone" | "holds"; others: "" | "behind" | "also" | "before"; tries: boolean; /** It came back many times, too early each time. */ later: boolean; /** Others have the same id. */ rounds: boolean; steps: boolean; logs: boolean; source: number; error: number; asked: number; /** Who asked is said. */ by: boolean; result: number };
const FIRST: Plan = { figures: ["Took", "Waited before", "Ended"].map((label) => ({ id: label, label })), job: "", tag: false, thing: false, waits: "", others: "", tries: false, later: false, rounds: false, steps: true, logs: true, source: 0, error: 0, asked: 3, by: false, result: 0 };
const planOf = (run: RunFile, trace: string, within: number, narrow: boolean): Plan => {
  const { asked, result } = textsOf(run);
  return {
    figures: figuresOf(run, within).map(({ id, label }) => ({ id, label })),
    job: run.kind,
    tag: run.state !== "DONE",
    thing: run.thing !== null,
    waits: !run.waitsFor ? "" : run.waitsFor.run ? "holds" : "alone",
    others: othersOf(run),
    // One try that is over is the run itself: its figures and its steps say it all.
    tries: run.clock !== null && (!run.putOff || run.tries.some(({ type }) => type !== "WAIT")) && (run.tries.length > 1 || !isOver(run) || run.lane !== null),
    later: run.putOff !== null,
    rounds: run.rounds.length > 0,
    steps: run.steps[trace] !== undefined,
    logs: run.logs.length > 0,
    source: run.source?.lines.length ?? 0,
    error: linesOfError(run, narrow),
    asked: linesOf(asked),
    by: Boolean(run.recorded?.by),
    result: linesOf(result),
  };
};

function RunPage() {
  const { id } = Route.useParams();
  const { at: { run: which } } = useAddress(Route);
  const asked = useRun(id, which);
  const file = (run?: RunFile) => <File key={id} id={id} run={run} />;
  return <Answer of={asked} waiting={file()}>{file}</Answer>;
}

/** A run, waiting or there: the same blocks at the same places. */
function File({ id, run }: { id: string; run?: RunFile }) {
  const { at, step } = useAddress(Route);
  const open = useOpen();
  const within = useWithin({ job: run?.kind });
  const picked = (run?.tries.find(({ trace }) => trace === at.try) ?? run?.tries.at(-1))?.trace ?? "";
  const narrow = useNarrow();
  const plan = usePlan("run", run && planOf(run, picked, within, narrow), FIRST);
  const by = run?.recorded?.by;
  const bad = run && isWrong(run) ? "bad" as const : undefined;
  const { source, recorded } = run ?? {};
  const asked = run
    ? <Asked run={run} meta={recorded && by && <>{"by "}{recorded.trace ? <Name bare of={{ is: "trace", id: recorded.trace, name: by.name }} /> : <Ident>{by.name}</Ident>}</>} />
    : <Asked waiting={plan} meta={plan.by && <Hole w={156} />} />;
  // Nothing took it yet, and nobody is before it: what it was asked is all there is.
  const isBare = !plan.waits && !plan.others && !plan.tries && !plan.later && !plan.steps && !plan.logs;
  const others = plan.others && <OthersBlock run={run} as={plan.others} />;
  return (
    <>
      <PageName up={run && run.about ? { label: run.kind, to: toOf({ is: "job", name: run.kind }).to } : undefined}>{run ? titleOf(run) : id}</PageName>
      <ObjectHeader
        kind="queue"
        tone={bad}
        name={run?.kind}
        mono
        tag={run ? <RunState run={run} whole /> : plan.tag && <Hole w={120} as="tag" />}
        menu={<ThingMenu of={{ is: "run", id }} isOpen kind="secondary"><MenuItem icon="copy" onSelect={() => copyText(id)}>Copy id</MenuItem>{run?.failure && <MenuItem onSelect={() => open({ is: "provider", name: run.failure!.host })}>{`Open ${run.failure.name}`}</MenuItem>}</ThingMenu>}
        actions={<RunActs run={run} beside={run ? run.thing && <ButtonLink render={<Go {...toOf({ is: "entity", of: run.thing.entity, id: run.thing.id })} />}>{`Open ${run.thing.entity}`}</ButtonLink> : plan.thing && <Hole w={104} as="control" />} />}
        facts={run ? <Figures label="This run" figures={figuresOf(run, within)} /> : <Figures waiting label="This run" figures={plan.figures} />}
      >
        <span className={css.facts}>{run ? <>{run.about && (run.said ? run.about : <Ident>{run.about}</Ident>)}{run.customer && <Name bare of={{ is: "account", ...run.customer }} />}{run.rounds.length > 0 && run.tries[0] && <span>{endedAt(run.tries[0].start)}</span>}<Team job={run.kind} /></> : <Hole w={160} />}</span>
      </ObjectHeader>
      <Screen
        of={{ screen: "run", id, name: run?.kind ?? plan.job }}
        label="Around this run"
        blocks={{
          ...(isBare && { asked }),
          waits: plan.waits && <WaitsBlock run={run} holds={plan.waits === "holds"} />,
          ...(plan.others === "before" && { others }),
          tries: plan.tries && <TriesBlock run={run} picked={picked} onPick={(trace) => step({ try: trace })} />,
          later: plan.later && <PutOffBlock run={run} picked={picked} onPick={(trace) => step({ try: trace })} />,
          steps: plan.steps && <StepsBlock run={run} trace={picked} />,
          error: run ? <RunError run={run} /> : plan.error > 0 && <RunError waiting={plan.error} />,
          logs: plan.logs && <LogsBlock fills run={run} onOpen={(event) => open({ is: "event", id: event })} />,
        }}
        rail={{
          source: plan.source > 0 && (
            <Block kind="file" tone={bad} title={source ? <Ident>{`${source.path}:${source.line}`}</Ident> : <Hole w={160} />} actions={source?.url && <ButtonLink render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
              {source ? <Code lang="ts" from={source.lines[0]?.n} hit={source.line}>{source.lines.map(({ text }) => text).join("\n")}</Code> : <Code lang="ts" waiting={plan.source} />}
            </Block>
          ),
          same: <SameThing run={run} waits={plan.thing} />,
          ...(plan.others !== "before" && others && { others }),
          rounds: plan.rounds && <RoundsBlock run={run} picked={run?.round ?? ""} onPick={(one) => step({ run: one, try: undefined })} />,
          ...(!isBare && { asked }),
        }}
      />
    </>
  );
}

/** A run that is about nothing is known by its job: its id says nothing to anybody, and stays in the menu. */
const titleOf = ({ about, kind, id }: RunFile) => about || kind || id;
const long = (ms: number) => say.read(say.since(0, Math.max(0, ms)));
const took = (ms: number) => say.read(say.length(ms));
/** Four figures, those that say something in the state it is in. */
function figuresOf(run: RunFile, within: number): Figure[] {
  const { tries, recorded, usual, now } = run;
  const [first, last] = [tries[0], lastTry(run)];
  const usually = (ms: number) => (ms ? `usually ${say.length(ms)}` : undefined);
  const lasts = within ? `${say.length(within)} at most` : usually(usual.took);
  const since = recorded ? Math.max(recorded.at, recorded.later) : run.began || now;
  /** Its last word, when it went wrong: the first thing that is read. */
  const why: Figure | false = last?.failed === true && { id: "why", label: run.failure ? `Refused by ${run.failure.name}` : "Error", value: spoken(last.code) || "Failed", note: `${say.count(tries.length)}${run.of ? ` of ${say.count(Math.max(run.of, tries.length))}` : ""} ${tries.length === 1 && !run.of ? "try" : "tries"}`, tone: "bad" };
  const tried: Figure = { id: "tries", label: tries.length === 1 ? "Try" : "Tries", value: say.count(tries.length), note: run.of ? `of ${say.count(Math.max(run.of, tries.length))}` : undefined };
  const before: Figure | false = Boolean(recorded && first) && { id: "before", label: "Waited before", ...took(Math.max(0, first!.start - since)), note: usually(usual.waited) };
  // Where they are listed, their block says how many.
  const others: Figure | false = run.waiting > 0 && !["behind", "also"].includes(othersOf(run)) && { id: "others", label: "Also waiting", value: say.count(run.waiting), unit: run.noun || undefined };
  const { putOff } = run;
  const list: (Figure | false)[] =
    putOff && run.state === "WAITING" && last?.ended
      ? [{ id: "later", label: "Put off", ...say.read(say.times(putOff.times, "time")), note: putOff.why || undefined }, { id: "waiting", label: "Waiting", ...long(now - since) }, last.retryAt > now ? { id: "next", label: "Next", ...long(last.retryAt - now), note: say.at(last.retryAt, "full") } : putOff.pace > 0 && { id: "pace", label: "Looks every", ...took(putOff.pace) }, others]
      :
    run.held && !run.held.by
      ? [{ id: "slot", label: "Nobody took it", ...long(now - run.held.since), note: usually(usual.waited), tone: "bad" }, tried, before]
      : !last || (!isOver(run) && last.ended)
      ? [why || tried, { id: "waiting", label: "Waiting", ...long(now - since), note: since && last ? `since ${say.at(since)}` : usually(usual.waited) }, Boolean(last && last.retryAt > now) && { id: "next", label: "Next try", value: say.at(last!.retryAt, "full"), note: say.ahead(last!.retryAt, now) }, last !== undefined && { id: "took", label: "Took", ...took(last.ended - last.start), note: usually(usual.took) }, others]
      : !last.ended
        ? [{ id: "slot", label: run.held?.passed ? "Since it was taken" : run.held ? `Blocked by ${run.held.by}` : "In its slot", ...long(now - last.start), note: lasts, ...(run.held && { tone: "bad" as const }) }, tried, before, others]
        : run.state === "FAILED"
          ? [why || tried, tries.length > 1 && { id: "over", label: "Over", ...long(last.ended - first!.start), note: `from ${say.at(first!.start)}` }, run.failure ? { id: "answer", label: "Last answer", value: run.failure.status ? String(run.failure.status) : "None", note: `after ${say.length(run.failure.took)}` } : { id: "took", label: "Took", ...took(last.ended - last.start), note: usually(usual.took) }, run.same > 0 && { id: "same", label: "Same error", ...say.read(say.times(run.same, "run")) }, before, run.pace > 0 && { id: "pace", label: "Runs every", ...took(run.pace) }]
          : [{ id: "took", label: "Took", ...took(last.ended - last.start), note: lasts }, tries.length > 1 && tried, before, run.pace > 0 && { id: "pace", label: "Runs every", ...took(run.pace) }, { id: "ended", label: "Ended", value: say.clock(last.ended, "second"), note: say.day(last.ended) === say.day(now) ? undefined : say.day(last.ended) }];
  return list.filter((one) => one !== false).slice(0, 4);
}
