import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { ProcessFile } from "@server/api/process-board.ts";
import type { VisitFile } from "@server/api/visits.ts";
import { processFileFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { toCome } from "../flows/blocks.tsx";
import css from "../flows/flows.module.css";
import { StepOfVisits, WhereTheyLeft } from "../flows/left.tsx";
import { ofThings, ofVisitFile } from "../flows/seen.ts";
import { type Around, aroundOf, loudOf, StepAround, WhoWaits } from "../flows/waits.tsx";
import { Answer, type Asked, Block, ButtonLink, Code, Figures, type FigureToCome, Hole, Ident, ObjectHeader, Reached, Split, Tabs, Tag, usePlan } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { BarTabs, BarTools, PageName } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";

const search = z.object({ q: typed, /** The step the page is about. */ at: z.string().optional().catch(undefined), view: z.enum(["code"]).optional().catch(undefined) });
export const Route = createFileRoute("/_app/flows/$id/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: FlowPage });

type File = { visits?: VisitFile; things?: ProcessFile };
/** What the wait keeps of this flow. `around`: the steps in its rail. A flow of visits has one of another kind. */
type Plan = { title: string; tag: boolean; acts: number; one: string; visits: boolean; code: boolean; figures: FigureToCome[]; steps: string[]; around: Around[]; rail: boolean };
const FIRST: Plan = { title: "", tag: false, acts: 0, one: "", visits: false, code: true, figures: ["Under way", "Stuck", "Late", "Finished"].map((label) => ({ id: label, label, trend: true })), steps: ["", "", "", ""], around: [], rail: false };

/** What a rule made from this flow watches. */
function ruleOf({ visits, things }: File) {
  if (things) return things.from && { rule: { when: { source: "question", ask: { from: things.from, measure: "count", where: [{ state: ["stuck", "failed"] }] } }, above: Math.max(1, things.process.late + things.process.failed), window: "1h" }, name: `${things.process.title}, late or failed` };
  // Half of its usual share: the limit is theirs to move.
  const last = visits!.steps.at(-1)!;
  return { rule: { when: { source: "question", ask: { from: `flow:${visits!.id}`, measure: { share: { reached: last.name } } }, below: true, atLeast: 30 }, below: Number(((visits!.usual?.through ?? visits!.done / (visits!.began || 1)) * 50).toPrecision(2)), window: "1h", unit: "%" }, name: `${visits!.title}, share that comes to ${last.label}` };
}

const planOf = (file: File, at: string | undefined): Plan => {
  const { visits, things } = file;
  const seen = visits ? ofVisitFile(visits) : ofThings(things!.process);
  const around = things ? aroundSteps(things, at).map(aroundOf) : [];
  return { title: seen.title, tag: seen.tag !== null, acts: Number(Boolean(ruleOf(file))) + Number(Boolean(visits?.issue)), one: things?.process.one ?? "", visits: visits !== undefined, code: Boolean((visits ?? things)?.code), figures: toCome(seen.figures), steps: seen.steps.map(({ label }) => label), around, rail: visits ? stepOf(visits, at) !== undefined : around.length > 0 };
};
const aroundSteps = ({ steps }: ProcessFile, at: string | undefined) => (at ? steps.filter(({ kind }) => kind === at) : loudOf(steps));
const stepOf = ({ steps }: VisitFile, at: string | undefined) => steps.find((step) => (at ? step.name === at : step.drop));

function FlowPage() {
  const { id } = Route.useParams();
  const { at: { q = "" } } = useAddress(Route);
  const asked = useScoped(processFileFn, { id, q: q || undefined });
  const page = (file?: File) => <Flow key={id} id={id} asked={asked} file={file} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** The page of a flow, waiting or there: how many came to each step, who stands there or where they went, and beside it what holds them. */
function Flow({ id, asked, file }: { id: string; asked: Asked<unknown>; file?: File }) {
  const { at: { q = "", at, view }, step } = useAddress(Route);
  const slim = useSlim();
  const plan = usePlan(`flow ${id}`, file && planOf(file, at), FIRST);
  const { visits, things } = file ?? {};
  const seen = visits ? ofVisitFile(visits) : things && ofThings(things.process);
  const code = (visits ?? things)?.code;
  const rule = file && ruleOf(file);
  const issue = visits?.issue;
  const { one } = plan;
  const what = one ? `Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}` : "Find one";
  const rail: ReactNode = !plan.rail ? null : plan.visits ? <StepOfVisits file={visits} step={visits && stepOf(visits, at)} /> : plan.around.map((place, i) => <StepAround key={place.label || i} place={place} step={things && aroundSteps(things, at)[i]} now={things?.now ?? 0} />);
  const list = plan.visits ? <WhereTheyLeft asked={asked} file={visits} at={at} /> : <WhoWaits key={id} flow={id} asked={asked} file={things} at={at} one={one} q={q} onClear={() => step({ q: undefined })} />;
  return (
    <>
      <PageName>{plan.title || id}</PageName>
      {plan.code && <BarTabs><Tabs label="This flow" tabs={[{ value: "steps", label: "Steps" }, { value: "code", label: "Code" }]} value={view ?? "steps"} onChange={(next) => step({ view: next === "code" ? "code" : undefined })} /></BarTabs>}
      {!view && !plan.visits && <BarTools><Find what={what} q={q} /></BarTools>}
      <ObjectHeader
        kind="steps"
        tone={seen?.isBad ? "bad" : undefined}
        name={seen?.title ?? (plan.title || undefined)}
        tag={seen ? seen.tag && <Tag tone={seen.tag.bad ? "bad" : "quiet"}>{seen.tag.says}</Tag> : plan.tag && <Hole w={112} as="tag" />}
        actions={file ? <>{rule && <ButtonLink render={<Go to="/alerts/new" search={rule} />}>Alert me</ButtonLink>}{issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue })} />}>Open issue</ButtonLink>}</> : Array.from({ length: plan.acts }, (_, i) => <Hole key={i} w={84} as="control" />)}
      >
        {visits?.within ? `within ${say.length(visits.within)}` : undefined}
      </ObjectHeader>
      {seen ? <Figures label={`Figures of ${plan.title}`} figures={seen.figures} /> : <Figures waiting label={`Figures of ${plan.title}`} figures={plan.figures} />}
      {view === "code" ? code && <Block kind="file" title={<Ident>{code.path}</Ident>}><Code lang="ts" from={code.from}>{code.lines.join("\n")}</Code></Block> : (
        <>
          <div className={css.whole}><Reached label="Steps" tall={120} steps={seen?.steps} waiting={plan.steps.every(Boolean) ? plan.steps : plan.steps.length} picked={at ?? ""} onPick={(next) => step({ at: next === at ? undefined : next })} /></div>
          {slim && rail}
          <Split label="This step" rail={slim ? null : rail}>{list}</Split>
        </>
      )}
    </>
  );
}
