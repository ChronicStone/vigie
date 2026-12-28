import type { LogListRow } from "@server/api/logs.ts";
import { useState } from "react";
import { logEventFn } from "@web/fns/explore.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Amount, Answer, ButtonLink, Code, copyText, Field, Fields, Hole, IconButton, Level, Menu, MenuItem, MenuLine, Over, Pairs, Read, Said, Section, Stack, usePlan } from "../kit/index.ts";
import { useScreen } from "../kit/slot.tsx";
import { Views } from "../definitions/view.tsx";
import { usePageOf } from "../shell/recorded-fields.tsx";
import { fieldsOf, thrownOf, wherefrom, wordsOf } from "./fields.ts";
import { isError, LEVEL, lineOf } from "./lines.tsx";
import css from "./logs.module.css";

type Event = Awaited<ReturnType<typeof logEventFn>>;
type Deeds = { words: readonly string[]; onOnly: (field: string, value: string) => void; onWithout: (field: string, value: string) => void; onAround: (event: { service: string; t: number }) => void; onAlert: (row: LogListRow) => void };

const causeOf = ({ view: { error } }: Event) => [["Why", error?.why], ["What to do", error?.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));
/** What a line of a kind has, kept for the wait of the next one. */
type Plan = { main: "issue" | "trace" | null; cause: string[]; stack: number; names: string[] };
const FIRST: Plan = { main: "trace", cause: [], stack: 0, names: ["host", "version"] };
const mainOf = ({ fingerprint, traceId }: Event) => (fingerprint ? "issue" : traceId ? "trace" : null);

/** One line, over the list: its words, why it failed, and every field of its event. Nothing is said twice. */
export function EntryDrawer({ row, onClose, onStep, ...deeds }: { /** Left out: no line is open. */ row: LogListRow | undefined; onClose: () => void; onStep: (by: number) => void } & Deeds) {
  const asked = useFn(logEventFn, { id: row?.id ?? "" }, { enabled: row !== undefined, staleTime: Infinity, refetchInterval: false });
  const event = row && asked.data;
  const pageOf = usePageOf();
  const fields = row && event && fieldsOf(row, event.attrs, { version: event.version, host: event.instance }, (name, value) => pageOf(name, value) !== undefined);
  const plan = usePlan<Plan>(`drawer of ${row?.kind} ${row?.level}`, event && fields && { main: mainOf(event), cause: causeOf(event).map(([name]) => name), stack: event.view.error?.stack?.split("\n").length ?? 0, names: fields.map(([name]) => name) }, FIRST);
  const go = useGo();
  const open = (subject: Subject) => { const { to, search } = toOf(subject); go(to, search); };
  const main = event ? mainOf(event) : plan.main;
  return (
    <Over label="This line" of={row?.id ?? null} onClose={onClose} title={row && <time dateTime={new Date(row.t).toISOString()}>{say.clock(row.t, "thousandth")}</time>} tag={row && <Level>{LEVEL[row.level] ?? row.level}</Level>}
      main={!main ? undefined : !event ? <Hole w={main === "issue" ? 92 : 94} as="control" /> : <ButtonLink kind="primary" render={<Go {...(main === "issue" ? toOf({ is: "issue", id: event.fingerprint }) : toTrace(event))} />}>{main === "issue" ? "Open issue" : "Open trace"}</ButtonLink>}
      actions={<>
        <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="More" />}>
          {row && <MenuItem onSelect={() => copyText(row.body)}>Copy line</MenuItem>}
          {event && row && <>
            <MenuItem onSelect={() => copyText(jsonOf(event))}>Copy JSON</MenuItem>
            <MenuItem onSelect={() => copyText(say.stamp(event.t))}>Copy time</MenuItem>
            <MenuItem onSelect={() => copyText(briefOf(event))}>Give to an agent</MenuItem>
            <MenuLine />
            {main === "issue" && event.traceId && <MenuItem onSelect={() => { const { to, search } = toTrace(event); go(to, search); }}>Open trace</MenuItem>}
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
      {row && <Answer of={asked} waiting={<Inside key={row.id} row={row} plan={plan} {...deeds} />}>{(its) => <Inside key={row.id} row={row} event={its} fields={fields} plan={plan} {...deeds} />}</Answer>}
    </Over>
  );
}
const toTrace = (event: Event) => ({ to: toOf({ is: "trace", id: event.traceId }).to, search: { span: event.spanId || undefined } });

/** From this many fields on, they can be looked through. */
const MANY = 15;
function Inside({ row, event, fields, plan, words, onOnly, onWithout }: { row: LogListRow; /** Left out while it is to come. */ event?: Event; fields?: ReturnType<typeof fieldsOf>; plan: Plan } & Deeds) {
  const go = useGo();
  const pageOf = usePageOf();
  const [sought, setSought] = useState("");
  const from = wherefrom(row);
  // Its words are known before what it says: they wait where they will stand.
  const thrown = !isError(row) ? undefined : event ? thrownOf(row, event.attrs) : { says: undefined, words: wordsOf(row) };
  const cause = event && causeOf(event);
  const stack = event?.view.error?.stack;
  const isSought = fields !== undefined && fields.length > MANY;
  const word = isSought ? sought.trim().toLowerCase() : "";
  const found = fields?.filter(([name, value]) => `${name} ${value}`.toLowerCase().includes(word));
  const { main } = useScreen({ screen: "log", id: row.id }, {
    blocks: {
      message: (
        <div className={css.message}>
          <p data-bad={thrown && ""}>{!thrown ? <Said words={words}>{lineOf(row)}</Said> : thrown.says ? <Said words={words}>{thrown.says}</Said> : <Hole w={240} />}</p>
          <p className={css.from}>
            {thrown?.words && <Said words={words}>{thrown.words}</Said>}{from && !thrown?.words.includes(from) && <Read>{from}</Read>}<Read>{row.service}</Read>
            {(row.status > 0 || row.duration > 0) && <span className={css.took}>{row.status > 0 && <Read as="status">{String(row.status)}</Read>}{row.duration > 0 && <span><Amount>{say.length(row.duration)}</Amount></span>}</span>}
          </p>
        </div>
      ),
      cause: (cause ?? plan.cause).length > 0 && (cause ? <Pairs rows={cause} /> : <Pairs waiting={plan.cause} />),
      stack: event ? stack && <Section title="Stack" actions={<IconButton kind="quiet" icon="copy" label="Copy the stack" onClick={() => copyText(stack)} />}><div className={css.stack}><Stack>{stack}</Stack></div></Section>
        : plan.stack > 0 && <Section title="Stack"><div className={css.stack}><Code lang="text" waiting={plan.stack} /></div></Section>,
      fields: found && event ? <Section title="Fields" actions={<>
        {isSought && <span className={css.sought}><Field label="Find a field" hideLabel placeholder="Find a field" icon="search" value={sought} onChange={({ currentTarget }) => setSought(currentTarget.value)} /></span>}
        <IconButton kind="quiet" icon="copy" label="Copy the fields" onClick={() => copyText(JSON.stringify(event.attrs, null, 2))} />
      </>}>
        <Fields of={found} leads={(name, value) => pageOf(name, value) !== undefined}
          tools={(name, value) => <>
            <IconButton kind="quiet" icon="filter" label="Filter by" tabIndex={-1} onClick={() => onOnly(name, value)} />
            <IconButton kind="quiet" icon="minus" label="Exclude" tabIndex={-1} onClick={() => onWithout(name, value)} />
            <IconButton kind="quiet" icon="copy" label="Copy" tabIndex={-1} onClick={() => copyText(value)} />
          </>}
          menu={(name, value) => {
            const page = pageOf(name, value);
            return <>
              {page && <><MenuItem onSelect={() => { const { to, search } = toOf(page); go(to, search); }}>Open</MenuItem><MenuLine /></>}
              <MenuItem onSelect={() => onOnly(name, value)}>Filter by</MenuItem>
              <MenuItem onSelect={() => onWithout(name, value)}>Exclude</MenuItem>
              <MenuItem onSelect={() => copyText(value)}>Copy</MenuItem>
            </>;
          }} />
      </Section> : <Section title="Fields"><Fields waiting of={plan.names.map((name) => [name, ""])} /></Section>,
      // What the renderers of the first version make of it.
      drawn: event && event.view.sections.length > 0 && event.view.sections.map(({ title, children }) => <Section key={title} title={title}><Views views={children} /></Section>),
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
