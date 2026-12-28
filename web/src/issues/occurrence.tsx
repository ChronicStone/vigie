import type { IssuePage, issueOccurrence } from "@server/api/issues.ts";
import type { Breadcrumb } from "@server/ingest/sentry/convert.ts";
import { issueOccurrenceFn } from "@web/fns/issues.ts";
import { useFn } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { at as when, clock, length } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { manyOf } from "../services/call.tsx";
import { Answer, Block, Button, ButtonLink, Code, type Kind, Line, Lines, Named, TimeLanes, Timeline, type TimelineStep, usePlan } from "../kit/index.ts";

type OneTime = Awaited<ReturnType<typeof issueOccurrence>>;
/** What the last one had, for the next that waits. */
type ToldPlan = { before: boolean; steps: boolean; /** Of what the app recorded. */ names: string[] };
export const TOLD: ToldPlan = { before: false, steps: true, names: ["operation", "outcome", "path", "reason", "requestId"] };
type Head = { isRun: boolean; hasTrace: boolean };
export const toldOf = ({ before, steps, attributes }: OneTime): ToldPlan => ({ before: Boolean(before?.length), steps: steps.length > 0, names: Object.keys(attributes) });

type Latest = IssuePage["latest"][number];
export const keyOf = ({ event, trace, at }: Latest) => event || trace || String(at);
export function useTold(issue: IssuePage | undefined, one: Latest | undefined) {
  const { env } = useScope();
  const asked = useFn(issueOccurrenceFn, { env, fp: issue?.fp ?? "", trace: one?.trace ?? "", event: one?.event ?? "" }, { enabled: Boolean(one), staleTime: Infinity, refetchInterval: false });
  return { asked, plan: usePlan("issue occurrence", asked.data && toldOf(asked.data), TOLD) };
}

/** What led to it, one time: what the person did, then the steps of the work. What the app recorded is among the occurrences. */
export function Before({ issue, one, isBeside = false }: { issue: IssuePage | undefined; one: Latest | undefined; /** Beside the list it is one of, which says whose it was. */ isBeside?: boolean }) {
  const { asked, plan } = useTold(issue, one);
  const head = usePlan<Head>("occurrence head", one && { isRun: Boolean(one.task), hasTrace: Boolean(one.trace) }, { isRun: false, hasTrace: true });
  if (issue && !one) return null;
  if (asked.data ? !asked.data.steps.length && !asked.data.before?.length : !plan.steps && !plan.before) return null;
  return (
    <Block
      kind="run"
      title="Before it broke"
      meta={isBeside ? undefined : one?.customer}
      actions={
        <>
          {!one && head.isRun && <Button kind="quiet" disabled>Open run</Button>}
          {!one && head.hasTrace && <Button kind="quiet" disabled>Open trace</Button>}
          {one?.task && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "run", id: one.task, trace: one.trace })} />}>Open run</ButtonLink>}
          {one?.trace && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "trace", id: one.trace })} />}>Open trace</ButtonLink>}
        </>
      }
    >
      <Answer of={asked} waiting={<>{plan.before && <Lines label="Just before" waiting />}{plan.steps && <TimeLanes waiting label={ONE} />}</>}>{(told) => <Led of={told} one={one!} />}</Answer>
    </Block>
  );
}
const ONE = "One time";
/** What the person did, then what the work waited for, on one clock: what broke is the last lane, in the red. */
function Led({ of: { before = [], lanes, steps }, one }: { of: OneTime; one: Latest }) {
  const isKnown = lanes?.lanes.some(({ bad }) => bad);
  // Nothing it asked failed: its own code did.
  const told = lanes && { ...lanes, lanes: lanes.lanes.map((lane) => (lane.kind === "code" && !isKnown && steps[0]?.failed ? { ...lane, bad: true, bars: lane.bars.map((bar, i) => ({ ...bar, bad: i === lane.bars.length - 1 })) } : lane)).toSorted((a, b) => Number(a.bad) - Number(b.bad)) };
  return (
    <>
      {before.length > 0 && <Lines label="Just before">{before.map((did, i) => <Did key={i} did={did} at={one.at} />)}</Lines>}
      {steps.length > 0 && <TimeLanes label={ONE} of={told} format={length} many={manyOf} open={(step) => ({ to: toOf({ is: "trace", id: one.trace }).to, search: { span: step } })} about={when(one.at).includes(":") ? clock(one.at, "second") : when(one.at, "full")} />}
    </>
  );
}
export const metaOf = ({ at, customer }: Latest) => [when(at, "full"), customer].filter(Boolean).join(", ");

const MADE_OF: Partial<Record<Kind, TimelineStep["as"]>> = { database: "database", provider: "provider", queue: "queue", cache: "cache" };
/** What came before it, what it did, and what the app said. */
export function Told({ of, at = 0, plan }: { of: OneTime; at?: number; plan?: undefined } | { of?: undefined; at?: undefined; plan: ToldPlan }) {
  if (!of) return <>{plan.before && <Lines label="Just before" waiting />}{plan.steps && <Timeline label="One time" waiting />}{plan.names.length > 0 && <Code lang="json" waiting={plan.names.length + 2} />}</>;
  const { before = [], steps, lasted, attributes } = of;
  return (
    <>
      {before.length > 0 && <Lines label="Just before">{before.map((one, i) => <Did key={i} did={one} at={at} />)}</Lines>}
      {steps.length > 0 && <Timeline label="One time" whole={lasted} format={length} steps={steps.map((step, i) => stepOf(step, i === 0))} />}
      {Object.keys(attributes).length > 0 && <Code lang="json">{JSON.stringify(nested(attributes), null, 2)}</Code>}
    </>
  );
}
/** The first one is the whole of it: it failed because one inside did. */
const stepOf = ({ id, name, kind, start, duration, failed, status }: OneTime["steps"][number], isWhole: boolean): TimelineStep => ({ id, name, kind, as: MADE_OF[kind] ?? "code", start, took: duration, bad: failed && !isWhole, figure: length(duration), ...(failed && !isWhole && status > 0 && { note: String(status) }) });

const kindOf = ({ category = "", method, url }: Breadcrumb): Kind => (method || /fetch|xhr|http/.test(category) ? "service" : /^ui|click|tap/.test(category) ? "person" : url || /navigation/.test(category) ? "browser" : "logs");
/** What the person did in the browser just before: how long before, in place of how long it took. */
function Did({ did, at }: { did: Breadcrumb; at: number }) {
  const bad = (did.status ?? 0) >= 500;
  const before = did.at ? Math.max(0, at - did.at) : null;
  return <Line name={<Named kind={kindOf(did)} bad={bad}>{[did.method, did.url, did.says].filter(Boolean).join(" ") || did.category || ""}</Named>} bad={bad} figure={bad ? String(did.status) : before === null ? undefined : `${before < 1000 ? "<1 s" : length(Math.round(before / 1000) * 1000)} before`} />;
}

/** Numbers as numbers and flags as flags, so the payload reads like what the app sent. */
export const nested = (attributes: Record<string, string>) => Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, /^-?\d{1,15}(\.\d+)?$/.test(value) ? Number(value) : value === "true" ? true : value === "false" ? false : value]));
