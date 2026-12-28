import type { LogListRow } from "@server/api/logs.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import { logEventFn } from "@web/fns/explore.ts";
import { tracePageFn } from "@web/fns/traces.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { fewSteps, lanesOf } from "@web/lib/steps.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, Button, ButtonLink, Code, type Figure, Figures, type FigureToCome, Hole, Ident, IconButton, Level, Menu, MenuItem, Pad, Pairs, Said, Stack, Timeline, toCome, usePlan, copyText } from "../kit/index.ts";
import { Views } from "../definitions/view.tsx";
import { useScreen } from "../kit/slot.tsx";
import { FieldsToCome, RecordedFields } from "../shell/recorded-fields.tsx";
import { LEVEL, lineOf } from "./lines.tsx";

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
type Plan = { named: boolean; says: boolean; figures: FigureToCome[]; acts: string[]; stack: number; cause: string[]; trace: boolean; fields: string[] };
const FIRST: Plan = { named: true, says: false, figures: [{ id: "status", label: "Status" }, { id: "took", label: "Duration" }, { id: "at", label: "Time" }], acts: ["Lines around it", "Open trace"], stack: 0, cause: [], trace: true, fields: ["service", "version", "host"] };
const planOf = (event: Event): Plan => ({ ...shownOf(toldBy(event)), figures: toCome(figuresOf(toldBy(event))), acts: actsOf(event), stack: event.view.error?.stack?.split("\n").length ?? 0, cause: causeOf(event).map(([name]) => name), trace: Boolean(event.traceId), fields: fieldsOf(event).map(([name]) => name) });

/** What a line says of a request or of a job, from the list or from the store. */
type Told = Pick<LogListRow, "t" | "body" | "method" | "route" | "status" | "duration" | "taskKind">;
const toldBy = ({ t, body, attrs }: Event): Told => ({ t, body, method: attrs.method ?? "", route: attrs["route.pattern"] ?? "", status: Number(attrs.status ?? 0), duration: Number(attrs.durationMs ?? 0), taskKind: attrs["task.kind"] ?? "" });
const nameOf = ({ method, route, taskKind }: Told) => (method && route ? `${method} ${route}` : taskKind);
/** A request is all in its name and its figures: its words are not said twice. */
const shownOf = (one: Told) => ({ named: nameOf(one) !== "", says: lineOf(one) !== nameOf(one) });
const figuresOf = (one: Told): Figure[] => (nameOf(one) ? [
  ...(one.status ? [{ id: "status", label: "Status", value: String(one.status), as: "status" as const }] : []),
  ...(one.duration ? [{ id: "took", label: "Duration", ...say.read(say.length(one.duration)) }] : []),
  { id: "at", label: "Time", value: say.clock(one.t, "second") },
] : []);
const actsOf = ({ taskId, fingerprint, traceId }: Event) => ["Lines around it", taskId && "Open run", fingerprint ? "Open issue" : traceId && "Open trace"].filter((act): act is string => Boolean(act));

const causeOf = ({ view: { error } }: Event) => [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));

function Whole({ id, row, event, plan, words, onField, onAround, onClose }: { id: string; row: LogListRow | undefined; event?: Event; plan: Plan } & Deeds) {
  const one = event ?? row;
  const go = useGo();
  const { env } = useScope();
  const trace = useFn(tracePageFn, { id: event?.traceId ?? "", env }, { enabled: Boolean(event?.traceId), staleTime: 60_000, refetchInterval: false });
  const told = event ? toldBy(event) : row;
  const name = told && nameOf(told);
  const figures = told && figuresOf(told);
  const level = one && (LEVEL[one.level] ?? one.level);
  const cause = event && causeOf(event);
  const { main } = useScreen({ screen: "log", id }, {
    blocks: {
      message: (
        <Block kind="logs" title={!one ? <Hole w={plan.named ? 180 : 96} /> : name ? <Ident>{name}</Ident> : say.clock(one.t, "thousandth")} tag={one ? (!name || level !== "info") && <Level>{level!}</Level> : !plan.named && <Hole w={36} />}
          actions={<>
            {event && <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="More" />}>
              {event.kind !== "log" && <MenuItem onSelect={() => go("/logs", { kind: event.kind === "operation" ? event.attrs.operation : event.kind, event: event.id, q: undefined, level: undefined })}>Others of its kind</MenuItem>}
              <MenuItem onSelect={() => copyText(JSON.stringify({ timestamp: new Date(event.t).toISOString(), level: event.level, service: event.service, message: event.body, ...event.attrs }, null, 2))}>Copy as JSON</MenuItem>
              <MenuItem onSelect={() => copyText(briefOf(event))}>Give to an agent</MenuItem>
            </Menu>}
            {onClose && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />}
          </>}
          footer={!event ? plan.acts.map((act) => <Hole key={act} w={act.length * 8 + 24} as="control" />) : <>
            <Button onClick={() => onAround(event)}>Lines around it</Button>
            {event.taskId && <ButtonLink render={<Go {...toOf({ is: "run", id: event.taskId, trace: event.traceId })} />}>Open run</ButtonLink>}
            {event.fingerprint ? <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: event.fingerprint })} />}>Open issue</ButtonLink> : event.traceId && !trace.isError && <ButtonLink kind="primary" render={<Go to={toOf({ is: "trace", id: event.traceId }).to} search={{ span: event.spanId || undefined }} />}>Open trace</ButtonLink>}
          </>}>
          {one && told ? <>{figures!.length > 0 && <Figures label="This line" figures={figures!} />}{shownOf(told).says && <Pad><Said words={words}>{lineOf(told)}</Said></Pad>}</> : <>{plan.figures.length > 0 && <Figures label="This line" waiting figures={plan.figures} />}{plan.says && <Pad><Hole w="80%" /></Pad>}</>}
        </Block>
      ),
      cause: (cause ?? plan.cause).length > 0 && <Block kind="issue" title="Cause">{cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />}</Block>,
      stack: event ? event.view.error?.stack && <Block kind="issue" title="Stack"><Stack>{event.view.error.stack}</Stack></Block> : plan.stack > 0 && <Block kind="issue" title="Stack"><Code lang="text" waiting={plan.stack} /></Block>,
      trace: event ? event.traceId && !trace.isError && <Trace id={event.traceId} of={trace.data} /> : plan.trace && <Block kind="traces" title="Trace"><Timeline waiting label="Its trace" /></Block>,
      fields: event ? <RecordedFields of={fieldsOf(event)} onField={onField} /> : <FieldsToCome names={plan.fields} />,
      // What the renderers of the first version make of it.
      drawn: event && event.view.sections.length > 0 && event.view.sections.map(({ title, children }) => <Block key={title} kind="logs" title={title}><Views views={children} /></Block>),
    },
  });
  return <>{main}</>;
}

/** Where the time went in its trace, in a few bars. */
function Trace({ id, of }: { id: string; of: TracePage | undefined }) {
  const go = useGo();
  const { to } = toOf({ is: "trace", id });
  return (
    <Block kind="traces" title="Trace" link={<Go to={to} />} meta={of && say.length(of.took || of.lasted)}>
      {of ? <Timeline label="Its trace" steps={lanesOf(fewSteps(of.steps, of.lasted))} whole={Math.max(1, of.lasted)} format={say.length} onPick={(step) => go(to, { span: step })} /> : <Timeline waiting label="Its trace" />}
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
