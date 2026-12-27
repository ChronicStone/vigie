import type { LogListRow } from "@server/api/logs.ts";
import { logEventFn } from "@web/fns/explore.ts";
import { tracePageFn } from "@web/fns/traces.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { fewSteps, lanesOf } from "@web/lib/steps.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Code, Hole, IconButton, Level, Menu, MenuItem, Pad, Pairs, Said, Stack, Timeline, usePlan, copyText } from "../kit/index.ts";
import { Views } from "../definitions/view.tsx";
import { useScreen } from "../kit/slot.tsx";
import { FieldsToCome, RecordedFields } from "../shell/recorded-fields.tsx";
import { LEVEL } from "./lines.tsx";

type Event = Awaited<ReturnType<typeof logEventFn>>;
type Deeds = { words: readonly string[]; onField: (field: string, value: string) => void; onAround: (event: { service: string; t: number }) => void; /** Left out on a phone, where the drawer has its own. */ onClose?: () => void };

/** Everything about one line: its words in full, why it failed, the trace it comes from, and its fields. The list has its words already: they do not wait for the rest. */
export function LineRail({ id, row, ...deeds }: { id: string; row: LogListRow | undefined } & Deeds) {
  const asked = useFn(logEventFn, { id }, { staleTime: Infinity, refetchInterval: false });
  const plan = usePlan("line beside", asked.data && planOf(asked.data), FIRST);
  return <Answer of={asked} waiting={<Whole id={id} row={row} plan={plan} {...deeds} />}>{(event) => <Whole id={id} row={row} event={event} plan={plan} {...deeds} />}</Answer>;
}

const ADDED = /^(error\.stack|error\.why|error\.fix|why|fix|vigie\.fingerprint)$/;
const fieldsOf = (event: Event) => [["service", event.service], ["version", event.version], ["host", event.instance], ...Object.entries(event.attrs)].filter((pair): pair is [string, string] => Boolean(pair[1]) && !ADDED.test(pair[0]!));
type Plan = { stack: number; cause: string[]; trace: boolean; fields: string[]; run: boolean };
const FIRST: Plan = { stack: 0, cause: [], trace: true, fields: ["service", "version", "host"], run: false };
const planOf = (event: Event): Plan => ({ stack: event.view.error?.stack?.split("\n").length ?? 0, cause: causeOf(event).map(([name]) => name), trace: Boolean(event.traceId), fields: fieldsOf(event).map(([name]) => name), run: Boolean(event.taskId) });
const causeOf = ({ view: { error } }: Event) => [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));

function Whole({ id, row, event, plan, words, onField, onAround, onClose }: { id: string; row: LogListRow | undefined; event?: Event; plan: Plan } & Deeds) {
  const one = event ?? row;
  const cause = event && causeOf(event);
  const { main } = useScreen({ screen: "log", id }, {
    blocks: {
      message: (
        <Block kind="logs" title={one ? say.clock(one.t, "thousandth") : <Hole w={96} />} tag={one ? <Level>{LEVEL[one.level] ?? one.level}</Level> : <Hole w={36} />}
          actions={<>
            {event && event.kind !== "log" && <ButtonLink kind="quiet" render={<Go to="/logs" search={{ kind: event.kind === "operation" ? event.attrs.operation : event.kind, event: event.id, q: undefined, level: undefined }} />}>Open</ButtonLink>}
            {event && <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="More" />}>
              <MenuItem onSelect={() => onAround(event)}>Lines around it</MenuItem>
              <MenuItem onSelect={() => copyText(JSON.stringify({ timestamp: new Date(event.t).toISOString(), level: event.level, service: event.service, message: event.body, ...event.attrs }, null, 2))}>Copy as JSON</MenuItem>
              <MenuItem onSelect={() => copyText(briefOf(event))}>Give to an agent</MenuItem>
            </Menu>}
            {onClose && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />}
          </>}
          footer={event?.taskId ? <ButtonLink render={<Go {...toOf({ is: "run", id: event.taskId, trace: event.traceId })} />}>Open run</ButtonLink> : !event && plan.run ? <Hole w={82} as="control" /> : undefined}>
          <Pad>{one ? <Said words={words}>{one.body}</Said> : <Hole w="80%" />}</Pad>
        </Block>
      ),
      cause: (cause ?? plan.cause).length > 0 && <Block kind="issue" title="Cause" actions={event && !event.view.error?.stack && issueLink(event)}>{cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />}</Block>,
      stack: event ? event.view.error?.stack && <Block kind="issue" title="Stack" actions={issueLink(event)}><Stack>{event.view.error.stack}</Stack></Block> : plan.stack > 0 && <Block kind="issue" title="Stack"><Code lang="text" waiting={plan.stack} /></Block>,
      trace: event ? event.traceId && <Trace id={event.traceId} span={event.spanId} /> : plan.trace && <Block kind="traces" title="Trace"><Timeline waiting label="Its trace" /></Block>,
      fields: event ? <RecordedFields of={fieldsOf(event)} onField={onField} /> : <FieldsToCome names={plan.fields} />,
      // What the renderers of the first version make of it.
      drawn: event && event.view.sections.length > 0 && event.view.sections.map(({ title, children }) => <Block key={title} kind="logs" title={title}><Views views={children} /></Block>),
    },
  });
  return <>{main}</>;
}

const issueLink = ({ fingerprint }: Event) => fingerprint && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "issue", id: fingerprint })} />}>Open issue</ButtonLink>;

/** Where the time went in its trace, in a few bars. */
function Trace({ id, span }: { id: string; span: string }) {
  const { env } = useScope();
  const go = useGo();
  const { data: trace, isError } = useFn(tracePageFn, { id, env }, { staleTime: 60_000, refetchInterval: false });
  if (isError) return null;
  const at = trace?.steps.some((step) => step.id === span) ? span : undefined;
  const whole = Math.max(1, trace?.lasted ?? 1);
  return (
    <Block kind="traces" title="Trace" meta={trace && say.length(trace.took || trace.lasted)} actions={<ButtonLink kind="quiet" render={<Go to={toOf({ is: "trace", id }).to} search={{ span: at }} />}>Open trace</ButtonLink>}>
      {trace ? <Timeline label="Its trace" steps={lanesOf(fewSteps(trace.steps, trace.lasted))} whole={whole} format={say.length} onPick={(step) => go(toOf({ is: "trace", id }).to, { span: step })} /> : <Timeline waiting label="Its trace" />}
    </Block>
  );
}

/** What an agent needs to start, and where it finds the rest. */
const briefOf = (event: Event) =>
  handed({
    asks: "Find out why the app wrote the line below, and what to do about it.",
    address: location.href,
    mcp: event.traceId ? `call open with id trace:${event.traceId} for what was going on around it.` : undefined,
    recorded: [
      `${event.service}, ${new Date(event.t).toISOString()}`,
      event.body,
      event.view.error?.why && `Why: ${event.view.error.why}`,
      event.view.error?.fix && `Its advice: ${event.view.error.fix}`,
      event.summary,
    ],
  });
