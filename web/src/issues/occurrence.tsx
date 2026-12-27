import { useState } from "react";
import type { IssuePage, issueOccurrence } from "@server/api/issues.ts";
import type { Breadcrumb } from "@server/ingest/sentry/convert.ts";
import { issueOccurrenceFn } from "@web/fns/issues.ts";
import { useFn } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { at as when, length } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, Button, ButtonLink, Code, Hole, IconButton, type Kind, Line, Lines, Named, Timeline, type TimelineStep, usePlan } from "../kit/index.ts";

export type OneTime = Awaited<ReturnType<typeof issueOccurrence>>;
/** What the last one had, for the next that waits. */
export type ToldPlan = { before: boolean; steps: boolean; fields: number };
export const TOLD: ToldPlan = { before: false, steps: true, fields: 8 };
type Head = { isRun: boolean; hasTrace: boolean };
export const toldOf = ({ before, steps, attributes }: OneTime): ToldPlan => ({ before: Boolean(before?.length), steps: steps.length > 0, fields: fieldsOf(attributes) });

/** One time it happened, in its steps, with everything the app said about it. The last one first; the arrows go back in time. */
export function Occurrence({ issue }: { issue?: IssuePage }) {
  const [picked, setPicked] = useState(0);
  const last = issue ? issue.latest.length - 1 : 0;
  const at = Math.min(picked, last);
  const one = issue?.latest[at];
  const { env } = useScope();
  const asked = useFn(issueOccurrenceFn, { env, fp: issue?.fp ?? "", trace: one?.trace ?? "", event: one?.event ?? "" }, { enabled: Boolean(one), staleTime: Infinity, refetchInterval: false });
  const plan = usePlan("occurrence", asked.data && toldOf(asked.data), TOLD);
  const head = usePlan<Head>("occurrence head", one && { isRun: Boolean(one.task), hasTrace: Boolean(one.trace) }, { isRun: false, hasTrace: true });
  if (issue && !one) return null;
  return (
    <Block
      kind="run"
      title={(issue ? issue.kind === "queue" : head.isRun) ? "One run" : "One time"}
      meta={one ? metaOf(one) : <Hole w={148} />}
      actions={
        <>
          <IconButton kind="quiet" icon="arrowUp" label="The one after" disabled={at === 0} onClick={() => setPicked(at - 1)} />
          <IconButton kind="quiet" icon="arrowDown" label="The one before" disabled={at >= last} onClick={() => setPicked(at + 1)} />
          {!one && head.isRun && <Button kind="quiet" disabled>Open run</Button>}
          {!one && head.hasTrace && <Button kind="quiet" disabled>Open trace</Button>}
          {one?.task && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "run", id: one.task, trace: one.trace })} />}>Open run</ButtonLink>}
          {one?.trace && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "trace", id: one.trace })} />}>Open trace</ButtonLink>}
        </>
      }
    >
      <Answer of={asked} waiting={<Told plan={plan} />}>{(told) => <Told of={told} at={one!.at} />}</Answer>
    </Block>
  );
}
export const metaOf = ({ at, customer }: IssuePage["latest"][number]) => [when(at, "full"), customer].filter(Boolean).join(", ");

const MADE_OF: Partial<Record<Kind, TimelineStep["as"]>> = { database: "database", provider: "provider", queue: "queue", cache: "cache" };
/** What came before it, what it did, and what the app said. */
export function Told({ of, at = 0, plan }: { of: OneTime; at?: number; plan?: undefined } | { of?: undefined; at?: undefined; plan: ToldPlan }) {
  if (!of) return <>{plan.before && <Lines label="Just before" waiting />}{plan.steps && <Timeline label="One time" waiting />}{plan.fields > 0 && <Code lang="json" waiting={plan.fields} />}</>;
  const { before = [], steps, lasted, attributes } = of;
  return (
    <>
      {before.length > 0 && <Lines label="Just before">{before.map((one, i) => <Before key={i} did={one} at={at} />)}</Lines>}
      {steps.length > 0 && <Timeline label="One time" whole={lasted} format={length} steps={steps.map((step, i) => stepOf(step, i === 0))} />}
      {fieldsOf(attributes) > 0 && <Code lang="json">{JSON.stringify(nested(attributes), null, 2)}</Code>}
    </>
  );
}
/** The first one is the whole of it: it failed because one inside did. */
const stepOf = ({ id, name, kind, start, duration, failed, status }: OneTime["steps"][number], isWhole: boolean): TimelineStep => ({ id, name, kind, as: MADE_OF[kind] ?? "code", start, took: duration, bad: failed && !isWhole, figure: length(duration), ...(failed && !isWhole && status > 0 && { note: String(status) }) });

const kindOf = ({ category = "", method, url }: Breadcrumb): Kind => (method || /fetch|xhr|http/.test(category) ? "service" : /^ui|click|tap/.test(category) ? "person" : url || /navigation/.test(category) ? "browser" : "logs");
/** What the person did in the browser just before: how long before, in place of how long it took. */
function Before({ did, at }: { did: Breadcrumb; at: number }) {
  const bad = (did.status ?? 0) >= 500;
  const before = did.at ? Math.max(0, at - did.at) : null;
  return <Line name={<Named kind={kindOf(did)} bad={bad}>{[did.method, did.url, did.says].filter(Boolean).join(" ") || did.category || ""}</Named>} bad={bad} figure={bad ? String(did.status) : before === null ? undefined : `${before < 1000 ? "<1 s" : length(Math.round(before / 1000) * 1000)} before`} />;
}

const fieldsOf = (attributes: Record<string, string>) => { const n = Object.keys(attributes).length; return n && n + 2; };
/** Numbers as numbers and flags as flags, so the payload reads like what the app sent. */
const nested = (attributes: Record<string, string>) => Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, /^-?\d{1,15}(\.\d+)?$/.test(value) ? Number(value) : value === "true" ? true : value === "false" ? false : value]));
