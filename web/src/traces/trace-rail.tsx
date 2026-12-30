import { useMemo } from "react";
import type { TracePage } from "@server/api/trace-page.ts";
import { tracePageFn } from "@web/fns/traces.ts";
import { errorStatus, useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { fewSteps, lanesOf } from "@web/lib/steps.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Empty, Hole, IconButton, Ident, Measure, Note, Pairs, Read, Tag, Timeline, UNKEPT, usePlan } from "../kit/index.ts";
import { LogLines } from "../shell/log-lines.tsx";
import { causeOf } from "./reading.ts";

type Beside = { /** Only the traces that have this. */ onOnly: (field: string, value: string) => void; /** Left out on a phone, where the drawer has its own. */ onClose?: () => void };
/** The reason in full when a rail has room for it after the name, else its status alone: the step that broke is red just below. */
const shortened = (why: string, before: number) => (before + why.length < 36 ? why : (/^\d{3}/.exec(why)?.[0] ?? "Failed"));

type Fact = { name: string; field: string; said: string; to?: Subject };
/** Who asked, where it ran: each keeps only its traces. */
const factsOf = ({ customer, service, host, version }: TracePage): Fact[] => [
  ...(customer ? [{ name: "Customer", field: "customer", said: customer.name, to: { is: "account", id: customer.id, name: customer.name } } as const] : []),
  { name: "Service", field: "service", said: service, to: { is: "service", name: service } },
  ...(host ? [{ name: "Host", field: "host", said: host }] : []),
  ...(version ? [{ name: "Release", field: "release", said: version, to: { is: "release", name: version } } as const] : []),
];
const LAST = 3;
type Plan = { tag: boolean; cause: string[]; logs: number; facts: string[] };
const FIRST: Plan = { tag: false, cause: [], logs: LAST, facts: ["Customer", "Service", "Host", "Release"] };
const planOf = (trace: TracePage): Plan => ({ tag: trace.failed || trace.refused, cause: causeOf(trace).map(([name]) => name), logs: Math.min(LAST, trace.logs.length), facts: factsOf(trace).map(({ name }) => name) });

/** One trace beside the list: how long, where the time went, why it failed, what it said, who and where. */
export function TraceRail({ id, ...rest }: { id: string } & Beside) {
  const { env } = useScope();
  const asked = useFn(tracePageFn, { id, env }, { staleTime: 60_000, refetchInterval: false });
  const plan = usePlan("trace beside", asked.data && planOf(asked.data), FIRST);
  if (asked.error && errorStatus(asked.error) === 404) return <Empty>This trace is gone</Empty>;
  return <Answer of={asked} waiting={<Whole plan={plan} {...rest} />}>{(trace) => <Whole trace={trace} plan={plan} {...rest} />}</Answer>;
}

function Whole({ trace, plan, onOnly, onClose }: { trace?: TracePage; plan: Plan } & Beside) {
  const go = useGo();
  const steps = useMemo(() => trace && lanesOf(fewSteps(trace.steps, trace.lasted)), [trace]);
  const facts = trace && factsOf(trace);
  const cause = trace && causeOf(trace);
  // A page says "GET /v1/cart" once: the name of a request holds its method already.
  const name = trace && (trace.route ? `${trace.method} ${trace.route}` : trace.name);
  const broke = trace && (trace.steps.findLast((step) => step.bad && !step.carried)?.why || "Failed");
  const usual = trace?.usual && trace.took !== null && (trace.took > trace.usual.ms * 1.5 || trace.took < trace.usual.ms / 1.5) ? `usually ${say.length(trace.usual.ms)}` : undefined;
  const logs = trace ? trace.logs.slice(-LAST) : undefined;
  return (
    <>
      <Block kind="traces" title={name ? <Ident>{name}</Ident> : <Hole w={180} />} tag={trace ? (trace.refused ? <Tag tone="warn">Refused</Tag> : trace.failed && <Tag>{shortened(broke!, name!.length)}</Tag>) : plan.tag && <Hole w={38} as="tag" />} actions={<>{trace ? <ButtonLink render={<Go {...toOf({ is: "trace", id: trace.id })} />}>Open trace</ButtonLink> : <Hole w={88} as="control" />}{onClose && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />}</>}>
        {trace ? <Measure {...say.read(say.took(trace.took || trace.lasted || trace.took))} label={`at ${say.moment(trace.at, "second")}`} aside={usual} /> : <Measure />}
        {trace ? steps!.length > 0 && <Timeline label="Where its time went" steps={steps!} whole={Math.max(1, trace.lasted)} format={say.length} onPick={(span) => go(toOf({ is: "trace", id: trace.id }).to, { span })} /> : <Timeline waiting label="Where its time went" />}
      </Block>
      {(cause ?? plan.cause).length > 0 && <Block kind="issue" title="Cause" actions={trace?.issue && <ButtonLink render={<Go {...toOf({ is: "issue", id: trace.issue })} />}>Open issue</ButtonLink>}>{cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />}</Block>}
      {(trace ? logs!.length > 0 || trace.counted : plan.logs > 0) && (
        <Block kind="logs" title="Logs" meta={trace && trace.logs.length > LAST ? say.count(trace.logs.length) : undefined} actions={trace && logs!.length > 0 && <ButtonLink render={<Go to="/logs" search={{ q: `trace:${trace.id}` }} />}>Open in logs</ButtonLink>}>
          {(!logs || logs.length > 0) && <LogLines lines={logs} trace={trace?.id} />}
          {trace?.counted && <Note>{UNKEPT}</Note>}
        </Block>
      )}
      <Block kind="steps" title="Fields">{facts ? <Pairs rows={facts.map(({ name: one, field, said, to }) => [one, field === "release" ? <Read key={field} as="release">{said}</Read> : said, to] as const)} onPress={(pressed) => { const fact = facts.find(({ name: one }) => one === pressed); if (fact) onOnly(fact.field, fact.said); }} /> : <Pairs waiting={plan.facts} onPress={() => {}} />}</Block>
    </>
  );
}
