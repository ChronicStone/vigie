import { createFileRoute } from "@tanstack/react-router";
import type { ProcessFile } from "@server/api/process-board.ts";
import type { VisitFile } from "@server/api/visits.ts";
import { processBoardFn, processFileFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import { z } from "@web/lib/search.ts";
import { spoken } from "@web/lib/spoken.ts";
import { toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { WhereTheyLeft } from "../flows/left.tsx";
import { type FlowPlan, ofThings, ofVisitFile, ofVisits, planOf, type Seen } from "../flows/seen.ts";
import { WhoWaits } from "../flows/waits.tsx";
import { Answer, type Asked, Block, ButtonLink, Code, Hole, IconButton, Ident, Menu, MenuItem, ObjectHeader, Reached, Tabs, Tag, usePlan } from "../kit/index.ts";
import { PageName } from "../shell/bar.tsx";

const search = z.object({ q: typed, /** The step the page is about. */ at: z.string().optional().catch(undefined), which: z.enum(["stuck", "waiting", "finished", "ended"]).optional().catch(undefined), view: z.enum(["code"]).optional().catch(undefined) });
export const Route = createFileRoute("/_app/flows/$id/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: FlowPage });

type File = { visits?: VisitFile; things?: ProcessFile };
const FIRST: FlowPlan = { title: "", tag: false, acts: 1, one: "", visits: false, fan: false, steps: 4 };

/** What a rule made from this flow watches. */
function ruleOf({ visits, things }: File) {
  if (things) return things.from && { rule: { when: { source: "question", ask: { from: things.from, measure: "count", where: [{ state: ["stuck", "failed"] }] } }, above: Math.max(1, things.process.late + things.process.failed), window: "1h" }, name: `${things.process.title}, late or failed` };
  // Half of its usual share: the limit is theirs to move.
  const last = visits!.steps.at(-1)!;
  return { rule: { when: { source: "question", ask: { from: `flow:${visits!.id}`, measure: { share: { reached: last.name } } }, below: true, atLeast: 30 }, below: Number(((visits!.usual?.through ?? visits!.done / (visits!.began || 1)) * 50).toPrecision(2)), window: "1h", unit: "%" }, name: `${visits!.title}, share that comes to ${last.label}` };
}

const seenOf = ({ visits, things }: File) => (visits ? ofVisitFile(visits) : ofThings(things!.process));
const actsOf = (file: File) => Number(Boolean(ruleOf(file))) + Number(Boolean(file.visits?.issue));

/** So many of them have a tab before the way to all. */
const BESIDE = 4;
/** The flows that need a person or that something goes through, the one that is read among them. */
function Beside({ id, title }: { id: string; title: string }) {
  const go = useGo();
  const { data } = useScoped(processBoardFn, {}, { refetchInterval: false });
  const all = data && [...data.processes.map(({ id: its, title: called, underWay }) => ({ value: its, label: called, count: underWay || undefined })), ...data.visits.map(({ id: its, title: called }) => ({ value: its, label: called, count: undefined }))];
  const own = { value: id, label: title || spoken(id), count: undefined };
  const first = all?.slice(0, BESIDE) ?? [own];
  const tabs = first.some(({ value }) => value === id) ? first : [...first.slice(0, -1), all?.find(({ value }) => value === id) ?? own];
  return <><Tabs label="Flows" tabs={tabs} value={id} onChange={(next) => go(toOf({ is: "flow", id: next }).to)} /><ButtonLink kind="act" render={<Go to="/flows" />}>{all ? `All ${all.length}` : "All"}</ButtonLink></>;
}

function FlowPage() {
  const { id } = Route.useParams();
  const { at: { q = "" } } = useAddress(Route);
  const asked = useScoped(processFileFn, { id, q: q || undefined });
  const page = (file?: File) => <Flow key={id} id={id} asked={asked} file={file} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** What the list of all flows says of this one. Its tabs ask for it, and it comes before who waits in it. */
function useEarly(id: string): Seen | undefined {
  const { data } = useScoped(processBoardFn, {}, { refetchInterval: false });
  const [thing, visit] = [data?.processes.find((one) => one.id === id), data?.visits.find((one) => one.id === id)];
  return thing ? ofThings(thing) : visit && ofVisits(visit);
}

/** The page of a flow, waiting or there: how many came to each step and who stands there, then each of them by what holds it, or where they went. */
function Flow({ id, asked, file }: { id: string; asked: Asked<unknown>; file?: File }) {
  const { at: { q = "", at, which, view }, step } = useAddress(Route);
  const open = useOpen();
  const early = useEarly(id);
  const seen = file ? seenOf(file) : early;
  const plan = usePlan(`flow ${id}`, file && planOf(seenOf(file), actsOf(file)), early ? planOf(early, early.one === undefined ? 1 : 0) : FIRST);
  const { visits, things } = file ?? {};
  // The first time, nothing is drawn under the name before the page knows what it will be: it would move.
  const isKnown = plan !== FIRST;
  const code = (visits ?? things)?.code;
  const rule = file && ruleOf(file);
  const issue = visits?.issue;
  const jobs = things?.steps.filter(({ kind, on = "job:" }) => on.startsWith("job:") && (!at || kind === at)) ?? [];
  const steps = <Reached label="Steps" as={plan.fan ? "fan" : "lanes"} high={plan.fan ? undefined : 16} ends={seen?.ends} steps={seen?.steps} waiting={plan.steps} picked={at ?? ""} onPick={(next) => step({ at: next === at ? undefined : next })} />;
  return (
    <>
      <PageName>{plan.title || spoken(id)}</PageName>
      <ObjectHeader
        kind="steps"
        tone={seen?.tag ? "bad" : undefined}
        over={<Beside id={id} title={plan.title} />}
        name={seen?.title ?? (plan.title || undefined)}
        tag={seen ? seen.tag && <Tag>{seen.tag}</Tag> : plan.tag && <Hole w={64} as="tag" />}
        menu={!file ? !seen && "waits" : (code || jobs.length > 0) && (
          <Menu align="end" trigger={<IconButton icon="more" label={`More for ${plan.title}`} />}>
            {code && <MenuItem onSelect={() => step({ view: view ? undefined : "code" })}>{view ? "Show its steps" : "Show its code"}</MenuItem>}
            {jobs.map(({ kind, label, on }) => <MenuItem key={kind} onSelect={() => open({ is: "job", name: on?.slice(4) ?? kind })}>{`Open queue of ${label}`}</MenuItem>)}
          </Menu>
        )}
        actions={file ? <>{rule && <ButtonLink render={<Go to="/alerts/new" search={rule} />}>Alert me</ButtonLink>}{issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue })} />}>Open issue</ButtonLink>}</> : Array.from({ length: plan.acts }, (_, i) => <Hole key={i} w={84} as="control" />)}
        facts={!view && isKnown && !plan.fan && steps}
      >
        {seen ? seen.said.map(({ n, of }) => <span key={of}><b>{n}</b> {of}</span>) : <><Hole w={88} /><Hole w={88} /></>}
      </ObjectHeader>
      {view ? code && <Block kind="file" title={<Ident>{code.path}</Ident>}><Code lang="ts" from={code.from}>{code.lines.join("\n")}</Code></Block> : isKnown && (
        <>
          {plan.fan && steps}
          {plan.visits ? <WhereTheyLeft asked={asked} file={visits} at={at} /> : <WhoWaits key={id} flow={id} asked={asked} file={things} at={at} which={which} onWhich={(next) => step({ which: next })} one={plan.one} q={q} onClear={() => step({ q: undefined })} />}
        </>
      )}
    </>
  );
}
