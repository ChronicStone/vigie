import type { LogListRow } from "@server/api/logs.ts";
import { type ReactNode, useDeferredValue, useState } from "react";
import { lineAboutFn, lineCodeFn, logEventFn } from "@web/fns/explore.ts";
import { eventStoryFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, BrokeAt, Button, ButtonLink, copyText, Field, type FieldDeeds, FieldRows, FieldRowsToCome, Happened, Hole, IconButton, Level, Menu, MenuItem, MenuLine, Over, Pairs, Said, Section, Tag, TimeSplit, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useScreen } from "../kit/slot.tsx";
import { usePageOf } from "../shell/recorded-fields.tsx";
import { countOf, foldedFirst, found, groupsOf, thrownOf } from "./fields.ts";
import { isError, LEVEL, lineOf } from "./lines.tsx";
import css from "./logs.module.css";
import { factsOf, ownPartsOf, partsOf, unusualFirst } from "./told.ts";
import { FROM_BROWSER, isFromBrowser } from "./words.ts";

type Event = Awaited<ReturnType<typeof logEventFn>>;
type Deeds = Pick<FieldDeeds, "onOnly" | "onWithout" | "isOn"> & { onAround: (event: { service: string; t: number }) => void; onAlert: (row: LogListRow) => void; /** What the project draws of its own events. */ draw: (views: Event["view"]["sections"][number]["children"]) => ReactNode };

/** What a line of its kind had, kept for the wait of the next one. */
type Plan = { main: "issue" | "trace" | null; isFromBrowser: boolean; facts: string[]; cause: string[]; broke: boolean; code: boolean; time: boolean; /** The titles of what the project draws. */ drawn: string[]; groups: { name: string; of: string[] }[] };
const FIRST: Plan = { main: "trace", isFromBrowser: false, facts: ["Status", "Took"], cause: [], broke: false, code: false, time: true, drawn: [], groups: [{ name: "Request", of: ["method", "path", "requestId"] }, { name: "App", of: ["service", "version", "host"] }] };
const mainOf = ({ fingerprint, traceId }: Event) => (fingerprint ? "issue" : traceId ? "trace" : null);
/** What the project's own definitions say of an error. What the line says by itself is among its fields already. */
const causeOf = ({ view: { error }, attrs }: Event) => {
  const said = new Set(Object.values(attrs));
  return [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]) && !said.has(pair[1]!));
};
const ONCE = { staleTime: Infinity, refetchInterval: false } as const;

/** One line, over the list: what happened, where it broke, where its time went, and every field of its event. A press on any value narrows the list behind it. */
export function EntryDrawer({ row, isOfKind, onClose, onStep, ...deeds }: { /** The list is of events like it: what is not as on the others is said first. */ isOfKind: boolean; /** Left out: no line is open. */ row: LogListRow | undefined; onClose: () => void; onStep: (by: number) => void } & Deeds) {
  const its = { id: row?.id ?? "" };
  const asked = useFn(logEventFn, its, { ...ONCE, enabled: row !== undefined });
  const event = row && asked.data;
  const broke = event?.frames.some(({ own }) => own) ?? false;
  const about = useFn(lineAboutFn, its, { ...ONCE, enabled: row !== undefined });
  const code = useFn(lineCodeFn, its, { ...ONCE, enabled: broke });
  const story = useFn(eventStoryFn, its, { ...ONCE, enabled: isOfKind && row !== undefined });
  const among = !isOfKind || story.isError ? null : row && story.data;
  const told = event && (about.data ?? (about.isError ? { usual: null, same: null, who: null, time: null } : undefined));
  const recorded = row && event && groupsOf(row, event.attrs, { version: event.version, host: event.instance, traceId: event.traceId });
  const groups = recorded && among !== undefined ? (among ? unusualFirst(recorded, among) : recorded) : undefined;
  const facts = event && told && factsOf(event, told);
  const time = told && among !== undefined ? (told.time?.kinds.length ? { steps: told.time.steps, parts: partsOf(told.time) } : among?.spent ? { steps: among.spent.parts.length, parts: ownPartsOf(among.spent) } : null) : undefined;
  const source = code.isError ? null : code.data;
  const isWhole = event && facts && groups && time !== undefined && (!broke || source !== undefined);
  const plan = usePlan<Plan>(`drawer of ${row?.kind} ${row?.level}${isOfKind ? " among its kind" : ""}`, isWhole ? { main: mainOf(event), isFromBrowser: isFromBrowser(event.attrs), facts: facts.map(({ label }) => label), cause: causeOf(event).map(([name]) => name), broke, code: Boolean(source), time: Boolean(time), drawn: event.view.sections.map(({ title }) => title), groups: groups.map(({ name, of }) => ({ name, of: of.map(([field]) => field) })) } : undefined, FIRST);
  const go = useGo();
  const open = (subject: Subject) => { const { to, search } = toOf(subject); go(to, search); };
  const main = event ? mainOf(event) : plan.main;
  const narrow = useNarrow();
  return (
    <Over label="This line" of={row?.id ?? null} onClose={onClose} tone={row && isError(row) ? "bad" : undefined} title={row && <time dateTime={new Date(row.t).toISOString()}>{say.moment(row.t, "thousandth")}</time>} tag={row && <><Level>{LEVEL[row.level] ?? row.level}</Level>{!narrow && <Sender event={event} plan={plan} />}</>}
      main={!main ? undefined : !event ? <Hole w={main === "issue" ? 92 : 94} as="control" /> : <ButtonLink kind="primary" render={<Go {...(main === "issue" ? toOf({ is: "issue", id: event.fingerprint }) : toTrace(event))} />}>{main === "issue" ? "Open issue" : "Open trace"}</ButtonLink>}
      actions={<>
        <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="More" />}>
          {row && <MenuItem onSelect={() => copyText(row.body)}>Copy line</MenuItem>}
          {event && row && <>
            <MenuItem onSelect={() => copyText(jsonOf(event))}>Copy JSON</MenuItem>
            <MenuItem onSelect={() => copyText(say.stamp(event.t))}>Copy time</MenuItem>
            <MenuItem onSelect={() => copyText(briefOf(event))}>Give to an agent</MenuItem>
            <MenuLine />
            {event.taskId && <MenuItem onSelect={() => open({ is: "run", id: event.taskId!, trace: event.traceId })}>Open run</MenuItem>}
            <MenuItem onSelect={() => deeds.onAround(event)}>Lines around it</MenuItem>
            {event.kind !== "log" && <MenuItem onSelect={() => go("/logs", { kind: event.kind === "operation" ? event.attrs.operation : event.kind, event: event.id, q: undefined, level: undefined })}>Others of its kind</MenuItem>}
            <MenuLine />
            <MenuItem onSelect={() => deeds.onAlert(row)}>Alert me</MenuItem>
          </>}
        </Menu>
        <IconButton kind="quiet" icon="arrowUp" label="Previous line" onClick={() => onStep(-1)} />
        <IconButton kind="quiet" icon="arrowDown" label="Next line" onClick={() => onStep(1)} />
      </>}>
      {row && <Answer of={asked} waiting={<Inside key={row.id} row={row} plan={plan} {...deeds} />}>{() => <Inside key={row.id} row={row} plan={plan} {...deeds} {...(isWhole && { event, facts, time, source, groups })} />}</Answer>}
    </Over>
  );
}
/** Said of what a page sent, and of nothing else. */
const Sender = ({ event, plan }: { event: Event | undefined; plan: Plan }) => (event ? isFromBrowser(event.attrs) && <Tag tone="quiet">{FROM_BROWSER}</Tag> : plan.isFromBrowser && <Hole w={102} as="tag" />);
const toTrace = (event: Event) => ({ to: toOf({ is: "trace", id: event.traceId }).to, search: { span: event.spanId || undefined } });

/** The pages of what every app records. */
const PAGES = new Map<string, (value: string, event: Event) => Subject | undefined>(Object.entries({
  "user.id": (id) => ({ is: "person", id }),
  "workspace.accountId": (id) => ({ is: "account", id }),
  "task.kind": (name) => ({ is: "job", name }),
  "task.id": (id, { traceId }) => ({ is: "run", id, trace: traceId }),
  traceId: (id) => ({ is: "trace", id }),
  "route.pattern": (route, { method }) => (method ? { is: "route", method, route } : undefined),
}));

/** Everything of it comes at once: one part that came after another would push the rest down under the pointer. */
type Known = { event: Event; facts: ReturnType<typeof factsOf>; time: { steps: number; parts: ReturnType<typeof partsOf> } | null | undefined; source: Awaited<ReturnType<typeof lineCodeFn>> | undefined; groups: ReturnType<typeof groupsOf> };
function Inside({ row, plan, draw, onOnly, onWithout, isOn, ...known }: { row: LogListRow; plan: Plan } & Deeds & Partial<Known>) {
  const { event, facts, time, source, groups } = known;
  const go = useGo();
  const narrow = useNarrow();
  const thingOf = usePageOf();
  const pageOf = (name: string, value: string): Subject | undefined => thingOf(name, value) ?? (event && PAGES.get(name)?.(value, event));
  const [sought, setSought] = useState("");
  const [pressed, setPressed] = useState<ReadonlySet<string>>(new Set());
  const word = useDeferredValue(sought);
  const isBad = isError(row);
  const shut = new Set(word || !groups ? [] : foldedFirst(groups));
  for (const name of pressed) if (!shut.delete(name)) shut.add(name);
  const fold = (name: string) => setPressed((now) => { const next = new Set(now); if (!next.delete(name)) next.add(name); return next; });
  const stack = event?.view.error?.stack;
  const shown = groups && found(groups, word);
  const cause = event ? causeOf(event) : undefined;
  const drawn = event ? event.view.sections : plan.drawn.map((title) => ({ title, children: undefined }));
  const { main } = useScreen({ screen: "log", id: row.id }, {
    blocks: {
      message: <Happened tag={narrow && (event ? isFromBrowser(event.attrs) : plan.isFromBrowser) && <Sender event={event} plan={plan} />} isError={isBad} says={!isBad ? <Said words={[]}>{lineOf(row)}</Said> : event ? thrownOf(row, event.attrs) : <Hole w={320} />} facts={facts ?? { waiting: plan.facts }} isOn={isOn} onOnly={onOnly} />,
      cause: (cause ?? plan.cause).length > 0 && <Section title="Cause">{cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />}</Section>,
      stack: event ? stack && event.frames.some(({ own }) => own) && <BrokeAt frames={event.frames} code={source} onCopy={() => copyText(stack)} />
        : plan.broke && <BrokeAt code={plan.code ? undefined : null} onCopy={() => {}} />,
      trace: event ? time && <Section title="Time" sum={say.times(time.steps, "step")} actions={mainOf(event) === "issue" && <ButtonLink render={<Go {...toTrace(event)} />}>Open trace</ButtonLink>}><TimeSplit parts={time.parts} /></Section>
        : plan.time && <Section title="Time"><TimeSplit waiting /></Section>,
      // With more under them they do not slide in a place of their own.
      fields: <Section fills={drawn.length === 0} title="Fields" sum={groups && say.count(countOf(groups))} actions={<>
        <Field label="Find a field or a value" hideLabel placeholder="Find a field or a value" icon="search" value={sought} onChange={({ currentTarget }) => setSought(currentTarget.value)} />
        <IconButton kind="quiet" icon="copy" label="Copy the fields" onClick={() => event && copyText(JSON.stringify(event.attrs, null, 2))} />
      </>}>
        {!shown ? <FieldRowsToCome groups={plan.groups} /> : shown.length ? <FieldRows groups={shown} all={groups} folded={shut} onFold={fold} onOnly={onOnly} onWithout={onWithout} isOn={isOn} onCopy={copyText} pageOf={(name, value) => { const page = pageOf(name, value); return page && (() => { const { to, search } = toOf(page); go(to, search); }); }} /> : <p className={css.none}>No field has it <Button kind="quiet" onClick={() => setSought("")}>Clear</Button></p>}
      </Section>,
      drawn: drawn.length > 0 && drawn.map(({ title, children }) => <Section key={title} title={title}>{children ? draw(children) : <Pairs waiting={[title]} />}</Section>),
    },
  });
  return main;
}
const jsonOf = (event: Event) => JSON.stringify({ timestamp: new Date(event.t).toISOString(), level: event.level, service: event.service, message: event.body, ...event.attrs }, null, 2);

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
