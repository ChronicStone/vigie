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
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, Button, ButtonLink, CopyButton, copyText, Figures, Hole, IconButton, LogLine, Menu, MenuItem, MenuLine, Over, Pairs, Said, Stack, Tag, Timeline, usePlan, Wide } from "../kit/index.ts";
import { useScreen } from "../kit/slot.tsx";
import { Views } from "../definitions/view.tsx";
import { usePageOf } from "../shell/recorded-fields.tsx";
import { LEVEL, lineOf } from "./lines.tsx";
import css from "./logs.module.css";

type Event = Awaited<ReturnType<typeof logEventFn>>;
type Deeds = { words: readonly string[]; onOnly: (field: string, value: string) => void; onWithout: (field: string, value: string) => void; onAround: (event: { service: string; t: number }) => void };

const useEvent = (row: LogListRow | undefined) => {
  const asked = useFn(logEventFn, { id: row?.id ?? "" }, { enabled: row !== undefined, staleTime: Infinity, refetchInterval: false });
  return { asked, plan: usePlan(`line of ${row?.kind}`, asked.data && planOf(asked.data), FIRST) };
};

/** What a line holds, under it: its words whole, why it failed, every field of its event, and beside them the trace it comes from. The list has its words already: they do not wait for the rest. */
export function Entry({ row, ...deeds }: { row: LogListRow } & Deeds) {
  const { asked, plan } = useEvent(row);
  return <Answer of={asked} waiting={<InPlace row={row} plan={plan} {...deeds} />}>{(event) => <InPlace row={row} event={event} plan={plan} {...deeds} />}</Answer>;
}

const ADDED = /^(error\.stack|error\.why|error\.fix|why|fix|vigie\.fingerprint)$/;
const fieldsOf = (event: Event) => [["level", LEVEL[event.level] ?? event.level], ["service", event.service], ["version", event.version], ["host", event.instance], ...Object.entries(event.attrs)].filter((pair): pair is [string, string] => Boolean(pair[1]) && !ADDED.test(pair[0]!));
/** What its line says already. */
const SAID = /^(level|service|status|durationMs|method|path|route\.pattern|task\.kind|outcome|reason)$/;
/** By the first word of their names, `user.id` among those of `user`: those of one word first, and last what the line says already. */
function familiesOf(fields: readonly (readonly [string, string])[]) {
  const all = Map.groupBy(fields, ([name]) => (SAID.test(name) ? "said" : name.includes(".") ? `of ${name.split(".", 1)[0]}` : ""));
  const said = all.get("said");
  all.delete("said");
  return [...(all.get("") ? [all.get("")!] : []), ...[...all].filter(([family]) => family).map(([, its]) => its), ...(said ? [said] : [])];
}
/** Words that are sure to be whole on their line are not said again under it. */
const LONG = 60;
const causeOf = ({ view: { error } }: Event) => [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));
type Plan = { acts: string[]; cause: string[]; trace: boolean; fields: string[] };
const FIRST: Plan = { acts: ["Lines around it", "Open trace"], cause: [], trace: true, fields: ["version", "host", "service"] };
const planOf = (event: Event): Plan => ({ acts: actsOf(event), cause: causeOf(event).map(([name]) => name), trace: Boolean(event.traceId), fields: fieldsOf(event).map(([name]) => name) });
const actsOf = ({ taskId, fingerprint, traceId }: Event) => ["Lines around it", taskId && "Open run", fingerprint && "Open issue", traceId && "Open trace"].filter((act): act is string => Boolean(act));

type Whole = { row: LogListRow; /** Left out while it is to come. */ event?: Event; plan: Plan } & Deeds;
function useTrace(event: Event | undefined) {
  const { env } = useScope();
  return useFn(tracePageFn, { id: event?.traceId ?? "", env }, { enabled: Boolean(event?.traceId), staleTime: 60_000, refetchInterval: false });
}
const ToTrace = ({ event }: { event: Event }) => !useTrace(event).isError && <ButtonLink render={<Go to={toOf({ is: "trace", id: event.traceId }).to} search={{ span: event.spanId || undefined }} />}>Open trace</ButtonLink>;
/** Its parts, wherever it is read. */
function useParts({ row, event, plan, words, onOnly, onWithout }: Whole, { most, long }: { /** Steps of its trace. */ most: number; long: number }) {
  const go = useGo();
  const trace = useTrace(event);
  const cause = event && causeOf(event);
  const pageOf = usePageOf();
  return {
    says: (row.body.length > long || row.body.includes("\n")) && <p className={css.says}><Said words={words}>{row.body}</Said></p>,
    cause: (cause ?? plan.cause).length > 0 && (cause ? <Pairs close rows={cause} /> : <Pairs close waiting={plan.cause} />),
    stack: event?.view.error?.stack && <Stack>{event.view.error.stack}</Stack>,
    trace: event ? event.traceId && !trace.isError && <Trace of={trace.data} event={event} most={most} /> : plan.trace && <Timeline waiting label="Its trace" />,
    fields: event ? <Wide groups={familiesOf(fieldsOf(event))} leads={(name, value) => pageOf(name, value) !== undefined} menu={(name, value) => {
      const page = pageOf(name, value);
      return (
        <>
          {page && <><MenuItem onSelect={() => { const { to, search } = toOf(page); go(to, search); }}>Open</MenuItem><MenuLine /></>}
          <MenuItem onSelect={() => onOnly(name, value)}>Only this</MenuItem>
          <MenuItem onSelect={() => onWithout(name, value)}>Without this</MenuItem>
          <MenuItem onSelect={() => copyText(value)}>Copy</MenuItem>
        </>
      );
    }} /> : <Wide waiting groups={familiesOf(plan.fields.map((name) => [name, ""]))} />,
    // What the renderers of the first version make of it.
    drawn: event && event.view.sections.length > 0 && event.view.sections.map(({ title, children }) => <section key={title} aria-label={title}><Views views={children} /></section>),
  };
}
const jsonOf = (event: Event) => JSON.stringify({ timestamp: new Date(event.t).toISOString(), level: event.level, service: event.service, message: event.body, ...event.attrs }, null, 2);
function useLess({ row, event }: { row?: LogListRow; event?: Event }) {
  const go = useGo();
  return row && event && <>
    <MenuItem onSelect={() => copyText(row.body)}>Copy the line</MenuItem>
    <MenuItem onSelect={() => copyText(briefOf(event))}>Give to an agent</MenuItem>
    {event.kind !== "log" && <MenuItem onSelect={() => go("/logs", { kind: event.kind === "operation" ? event.attrs.operation : event.kind, event: event.id, q: undefined, level: undefined })}>Others of its kind</MenuItem>}
  </>;
}

function InPlace(whole: Whole) {
  const { row, event, plan, onAround } = whole;
  const { says, ...parts } = useParts(whole, { most: 14, long: LONG });
  const less = useLess(whole);
  const when = say.stamp(row.t);
  const { main } = useScreen({ screen: "log", id: row.id }, {
    blocks: {
      message: (
        <div className={css.message}>
          <header>
            <span className={css.when}><time dateTime={new Date(row.t).toISOString()}><LogLine>{when}</LogLine></time><IconButton kind="quiet" icon="copy" label="Copy the time" onClick={() => copyText(when)} /></span>
            <span className={css.acts}>
              {!event ? plan.acts.map((act) => <Hole key={act} w={act.length * 7 + 24} as="control" />) : <>
                <Button onClick={() => onAround(event)}>Lines around it</Button>
                {event.taskId && <ButtonLink render={<Go {...toOf({ is: "run", id: event.taskId, trace: event.traceId })} />}>Open run</ButtonLink>}
                {event.fingerprint && <ButtonLink render={<Go {...toOf({ is: "issue", id: event.fingerprint })} />}>Open issue</ButtonLink>}
                {event.traceId && <ToTrace event={event} />}
                <CopyButton text={jsonOf(event)}>Copy as JSON</CopyButton>
                <Menu align="end" trigger={<IconButton icon="more" label="More" />}>{less}</Menu>
              </>}
            </span>
          </header>
          {says}
        </div>
      ),
      ...parts,
    },
  });
  return <div className={css.entry}>{main}</div>;
}

const TONE = { error: "bad", warn: "warn" } as const;
/** The same in a drawer over the list: its words and what is done with it in the header, four facts, then its trace and its event, one under the other. */
export function EntryDrawer({ row, onClose, onStep, ...deeds }: { /** Left out: no line is open. */ row: LogListRow | undefined; onClose: () => void; onStep: (by: number) => void } & Deeds) {
  const { asked, plan } = useEvent(row);
  const event = row && asked.data;
  const go = useGo();
  const less = useLess({ row, event });
  const level = row && (LEVEL[row.level] ?? row.level);
  const open = (subject: Subject) => { const { to, search } = toOf(subject); go(to, search); };
  return (
    <Over label="This line" of={row?.id ?? null} onClose={onClose} title={row && <Said words={deeds.words}>{lineOf(row)}</Said>} tag={level && <Tag tone={TONE[level as keyof typeof TONE] ?? "quiet"}>{level}</Tag>}
      actions={<>
        <IconButton kind="quiet" icon="arrowUp" label="Previous line" onClick={() => onStep(-1)} />
        <IconButton kind="quiet" icon="arrowDown" label="Next line" onClick={() => onStep(1)} />
        {event ? event.traceId && <ToTrace event={event} /> : plan.trace && <Hole w={92} as="control" />}
        <Menu align="end" trigger={<IconButton icon="more" label="More" />}>
          {event && <>
            <MenuItem onSelect={() => deeds.onAround(event)}>Lines around it</MenuItem>
            {event.taskId && <MenuItem onSelect={() => open({ is: "run", id: event.taskId!, trace: event.traceId })}>Open run</MenuItem>}
            {event.fingerprint && <MenuItem onSelect={() => open({ is: "issue", id: event.fingerprint! })}>Open issue</MenuItem>}
            <MenuLine />
            <MenuItem onSelect={() => copyText(jsonOf(event))}>Copy as JSON</MenuItem>
            <MenuItem onSelect={() => copyText(say.stamp(event.t))}>Copy the time</MenuItem>
          </>}
          {less}
        </Menu>
      </>}
      facts={row && <Figures label="Of this line" figures={[
        { id: "time", label: "Time", value: say.clock(row.t, "thousandth") },
        { id: "service", label: "Service", value: row.service },
        ...(row.status > 0 ? [{ id: "status", label: "Status", value: `${row.status}`, as: "status" as const }] : []),
        ...(row.duration > 0 ? [{ id: "took", label: "Duration", ...say.read(say.length(row.duration)) }] : []),
      ]} />}>
      {row && <Answer of={asked} waiting={<InOne row={row} plan={plan} {...deeds} />}>{(its) => <InOne row={row} event={its} plan={plan} {...deeds} />}</Answer>}
    </Over>
  );
}
function InOne(whole: Whole) {
  const { says, trace, ...parts } = useParts(whole, { most: 8, long: 40 });
  const { main } = useScreen({ screen: "log", id: whole.row.id }, { blocks: { message: says, trace, ...parts } });
  return <div className={css.entry} data-drawer="">{main}</div>;
}

/** Its trace: the whole, its longest steps, whatever broke, and the step that wrote this line. A mark across them says when it did. */
function Trace({ of, event, most }: { of: TracePage | undefined; event: Event; most: number }) {
  const go = useGo();
  const { to } = toOf({ is: "trace", id: event.traceId });
  if (!of) return <Timeline waiting label="Its trace" />;
  const mine = of.steps.find(({ id, logs }) => id === event.spanId || logs.includes(event.id));
  const few = new Set([of.steps.find(({ parent, missing }) => parent === null && !missing), mine, ...fewSteps(of.steps, of.lasted, most)]);
  const whole = Math.max(1, of.lasted);
  const at = Math.min(whole, Math.max(0, of.logs.find(({ id }) => id === event.id)?.at ?? event.t - of.at));
  return <Timeline label="Its trace" steps={lanesOf(of.steps.filter((step) => few.has(step)))} whole={whole} format={say.length} hours={{ from: "0", to: say.length(whole), now: { at, label: "This line" } }} picked={mine?.id} onPick={(step) => go(to, { span: step })} />;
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
