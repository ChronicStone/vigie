import { createFileRoute } from "@tanstack/react-router";
import type { RunFile } from "@server/api/run-file.ts";
import { useAddress } from "@web/lib/address.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { useWithin } from "@web/lib/known.ts";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { Asked, isWrong, lastTry, linesOf, linesOfError, nameOfRun, RunActs, RunError, RunState, textsOf, useRun } from "../jobs/run.tsx";
import { LogsBlock, OthersBlock, StepsBlock, TriesBlock, WaitsBlock } from "../jobs/tries.tsx";
import css from "../jobs/run.module.css";
import { isOver } from "../jobs/words.ts";
import { Answer, Block, ButtonLink, Code, copyText, Figures, type Figure, type FigureToCome, Hole, Ident, MenuItem, Name, ObjectHeader, ThingMenu, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Screen } from "../kit/slot.tsx";
import { PageName } from "../shell/bar.tsx";
import { Team } from "../shell/team.tsx";

export const Route = createFileRoute("/_app/jobs/runs/$id")({ validateSearch: z.object({ /** The trace of the try whose steps are shown. */ try: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: RunPage });

/** Which blocks stand on the page of a run, and how long its texts are. */
type Plan = { figures: FigureToCome[]; job: string; tag: boolean; /** It is about a thing of the app, which has a page. */ thing: boolean; waits: "" | "alone" | "holds"; others: "" | "behind" | "before"; tries: boolean; steps: boolean; logs: boolean; source: number; error: number; asked: number; /** Who asked is said. */ by: boolean; result: number };
const FIRST: Plan = { figures: ["Took", "Try", "Waited before", "Ended"].map((label) => ({ id: label, label })), job: "", tag: false, thing: false, waits: "", others: "", tries: true, steps: true, logs: true, source: 0, error: 0, asked: 3, by: false, result: 0 };
const planOf = (run: RunFile, trace: string, within: number, narrow: boolean): Plan => {
  const { asked, result } = textsOf(run);
  return {
    figures: figuresOf(run, within).map(({ id, label }) => ({ id, label })),
    job: run.kind,
    tag: run.state !== "DONE",
    thing: run.thing !== null,
    waits: !run.waitsFor ? "" : run.waitsFor.run ? "holds" : "alone",
    others: !run.others.length ? "" : run.state === "HELD" ? "behind" : "before",
    tries: run.clock !== null,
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
  const asked = useRun(id);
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
  const others = plan.others && <OthersBlock run={run} held={plan.others === "behind"} />;
  return (
    <>
      <PageName>{run ? nameOfRun(run) : id}</PageName>
      <ObjectHeader
        kind="run"
        tone={bad}
        name={run && nameOfRun(run)}
        mono={!run?.said}
        tag={run ? <><RunState run={run} whole /><Team job={run.kind} /></> : plan.tag && <Hole w={120} as="tag" />}
        menu={<ThingMenu of={{ is: "run", id }} isOpen kind="secondary"><MenuItem icon="copy" onSelect={() => copyText(id)}>Copy id</MenuItem></ThingMenu>}
        actions={<>{run ? run.thing && <ButtonLink render={<Go {...toOf({ is: "entity", of: run.thing.entity, id: run.thing.id })} />}>{`Open ${run.thing.entity}`}</ButtonLink> : plan.thing && <Hole w={104} as="control" />}<RunActs run={run} /></>}
      >
        <span className={css.facts}>{run ? <><Name bare of={{ is: "job", name: run.kind }} />{run.customer && <Name bare of={{ is: "account", ...run.customer }} />}</> : <Hole w={160} />}</span>
      </ObjectHeader>
      {run ? <Figures label="This run" figures={figuresOf(run, within)} /> : <Figures waiting label="This run" figures={plan.figures} />}
      <Screen
        of={{ screen: "run", id, name: run?.kind ?? plan.job }}
        label="Around this run"
        blocks={{
          waits: plan.waits && <WaitsBlock run={run} holds={plan.waits === "holds"} />,
          ...(plan.others !== "behind" && { others }),
          tries: plan.tries && <TriesBlock run={run} picked={picked} onPick={(trace) => step({ try: trace })} />,
          steps: plan.steps && <StepsBlock run={run} trace={picked} />,
          logs: plan.logs && <LogsBlock run={run} onOpen={(event) => open({ is: "event", id: event })} />,
        }}
        rail={{
          source: plan.source > 0 && (
            <Block kind="file" tone={bad} title={source ? <Ident>{`${source.path}:${source.line}`}</Ident> : <Hole w={160} />} actions={source?.url && <ButtonLink kind="quiet" render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
              {source ? <Code lang="ts" from={source.lines[0]?.n} hit={source.line}>{source.lines.map(({ text }) => text).join("\n")}</Code> : <Code lang="ts" waiting={plan.source} />}
            </Block>
          ),
          error: run ? <RunError run={run} /> : plan.error > 0 && <RunError waiting={plan.error} />,
          asked: run
            ? <Asked run={run} meta={recorded && by && <>{"by "}{recorded.trace ? <Name bare of={{ is: "trace", id: recorded.trace, name: by.name }} /> : <Ident>{by.name}</Ident>}</>} />
            : <Asked waiting={plan} meta={plan.by && <Hole w={156} />} />,
          ...(plan.others === "behind" && { others }),
        }}
      />
    </>
  );
}

const long = (ms: number) => say.read(say.since(0, Math.max(0, ms)));
const took = (ms: number) => say.read(say.length(ms));
/** Four figures, those that say something in the state it is in. */
function figuresOf(run: RunFile, within: number): Figure[] {
  const { tries, recorded, usual, now } = run;
  const [first, last] = [tries[0], lastTry(run)];
  const usually = (ms: number) => (ms ? `usually ${say.length(ms)}` : undefined);
  const lasts = within ? `${say.length(within)} at most` : usually(usual.took);
  const since = recorded ? Math.max(recorded.at, recorded.later) : (first?.start ?? now);
  const tried: Figure = { id: "tries", label: tries.length === 1 ? "Try" : "Tries", value: say.count(tries.length), note: run.of ? `of ${say.count(Math.max(run.of, tries.length))}` : undefined };
  const before: Figure | false = Boolean(recorded && first) && { id: "before", label: "Waited before", ...took(Math.max(0, first!.start - since)), note: usually(usual.waited) };
  const others: Figure | false = run.waiting > 0 && { id: "others", label: run.state === "HELD" ? "Behind it" : "Also waiting", value: say.count(run.waiting), unit: run.noun || undefined };
  const list: (Figure | false)[] =
    run.held && !run.held.by
      ? [{ id: "slot", label: "Nobody took it", ...long(now - run.held.since), note: usually(usual.waited) }, tried, before]
      : !last || (!isOver(run) && last.ended)
      ? [tried, Boolean(last && last.retryAt > now) && { id: "next", label: "Next try", ...long(last!.retryAt - now), note: `at ${say.clock(last!.retryAt)}` }, { id: "waiting", label: "Waiting", ...long(now - since), note: usually(usual.waited) }, others]
      : !last.ended
        ? [{ id: "slot", label: run.held?.passed ? "Since it was taken" : "In its slot", ...long(now - last.start), note: lasts }, tried, before, others]
        : run.state === "FAILED"
          ? [tried, tries.length > 1 && { id: "over", label: "Over", ...long(last.ended - first!.start), note: `from ${say.at(first!.start)}` }, run.failure ? { id: "answer", label: "Last answer", value: run.failure.status ? String(run.failure.status) : "None", note: `after ${say.length(run.failure.took)}` } : { id: "took", label: "Took", ...took(last.ended - last.start), note: usually(usual.took) }, run.same > 0 && { id: "same", label: "Same error", ...say.read(say.times(run.same, "run")) }, before]
          : [{ id: "took", label: "Took", ...took(last.ended - last.start), note: lasts }, tried, before, { id: "ended", label: "Ended", value: say.clock(last.ended, "second"), note: say.day(last.ended) === say.day(now) ? undefined : say.day(last.ended) }];
  return list.filter((one) => one !== false).slice(0, 4);
}
