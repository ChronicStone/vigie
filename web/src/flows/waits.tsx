import type { ProcessFile, StepFile, Waiting } from "@server/api/process-board.ts";
import { useMemo } from "react";
import { Go, useOpen } from "@web/lib/go.tsx";
import { useBriefs } from "@web/lib/definitions.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf, whoIs } from "@web/lib/subject.ts";
import { written } from "@web/lib/write.ts";
import { RunButton, useMay } from "../shell/act.tsx";
import { useTyped } from "../shell/typed.ts";
import { type Asked, Block, ButtonLink, columnsOf, type Columns, Empty, Field, Hole, IconButton, Ident, Jam, Line, Lines, Measure, Menu, MenuItem, Pairs, Read, State, Table, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { subjectOf } from "./blocks.tsx";
import css from "./flows.module.css";
import { isStuck, kindOf } from "./seen.ts";

/** One of them, where it stands. */
type One = { key: string; name: string; customer: string; worth: string; step: string; label: string; says: string; bad: boolean; late: boolean; since: number; planned: boolean; subject: Subject };
/** Which columns have something to say, so that none is empty. `worth`: what the project calls it. `name`: how many letters, so that it is not cut. */
type Told = { name: number; customer: boolean; worth: string; says: boolean };
const FIRST: Told = { name: 12, customer: true, worth: "", says: false };
const longest = (all: readonly string[], most: number) => Math.min(most, Math.ceil(Math.max(0, ...all.map((one) => one.length)) / 4) * 4);

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Why it failed is on its own page: a code in one row of fifty takes the room of the names. */
const saysOf = ({ state, late }: Waiting) => (state === "failed" ? "Failed" : state === "held" ? "Blocked" : state === "scheduled" ? "Planned" : late ? "Late" : "");
const row = columnsOf<One>();
const columnsFor = (one: string, { name, customer, worth, says }: Told, now: number, narrow: boolean): Columns<One> => [
  row.accessor("name", { header: one ? upper(one) : "Name", cell: ({ row: { original } }) => (narrow && original.bad ? <State tone="bad"><Ident>{original.name}</Ident></State> : <Ident>{original.name}</Ident>), meta: { width: `minmax(${name * 8 + 36}px, 0.4fr)`, phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(customer ? [row.accessor("customer", { header: "Customer", meta: { width: "minmax(170px, 1.3fr)", phone: "under", waits: "name" } })] : []),
  ...(worth ? [row.accessor("worth", { header: worth, enableSorting: false, meta: { width: "112px", align: "end", phone: "88px" } })] : []),
  ...(says ? [row.accessor("says", { header: "State", cell: ({ row: { original } }) => original.says && <State tone={original.bad ? "bad" : "quiet"}>{original.says}</State>, meta: { width: "minmax(96px, 0.4fr)", phone: false } })] : []),
  row.accessor("since", { header: "For", cell: ({ row: { original } }) => <span className={original.late ? undefined : css.quiet}><Read>{original.planned ? (original.since > now ? say.ahead(original.since, now) : "planned") : say.since(original.since, now)}</Read></span>, meta: { width: "124px", align: "end", phone: "108px" } }),
];
const stepOf = ({ label }: One) => label;

/** Everyone who stands somewhere in the flow, step by step, or at one step of it, the longest first. While someone is looked for, those who are through as well. */
export function WhoWaits({ flow, asked, file, at, one, noun, q, onClear }: { flow: string; asked: Asked<unknown>; file?: ProcessFile; at?: string; /** "order" */ one: string; /** "orders" */ noun: string; q: string; onClear: () => void }) {
  const open = useOpen();
  const narrow = useNarrow();
  const [text, setText] = useTyped(q);
  const what = one ? `Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}` : "Find one";
  const { process, steps, finished = [], now = 0 } = file ?? {};
  const waits = useMemo(() => steps?.filter(({ kind }) => !at || kind === at).flatMap((step) => step.waits.map((wait) => ({ wait, step }))), [steps, at]);
  const things = useMemo(() => [...(waits ?? []).flatMap(({ wait }) => wait.thing ?? []), ...finished.flatMap(({ thing }) => thing ?? [])], [waits, finished]);
  const { of } = useBriefs(things, true);
  const worthOf = (thing: Waiting["thing"]) => (thing ? of(thing)?.facts?.find(({ kind, hidden }) => kind === "money" && !hidden) : undefined);
  const about = ({ name, customer, thing }: Pick<Waiting, "name" | "customer" | "thing">) => {
    const [brief, worth] = [thing && of(thing), worthOf(thing)];
    const called = brief?.name ?? name;
    // "Order 7821" under a column called Order.
    return { name: one && called.toLowerCase().startsWith(`${one.toLowerCase()} `) ? called.slice(one.length + 1) : called, customer, worth: worth ? written(worth.value, worth) : "" };
  };
  const rows = waits && process && [
    ...waits.map(({ wait, step }): One => ({ key: `${step.kind} ${wait.key}`, ...about(wait), step: step.kind, label: step.label, says: saysOf(wait), bad: wait.state === "failed" || wait.state === "held", late: wait.late, since: wait.since, planned: wait.state === "scheduled", subject: subjectOf(process.id, wait) })),
    ...(at ? [] : finished.map((done): One => ({ key: `done ${done.key}`, ...about(done), step: "", label: "Finished", says: "", bad: false, late: false, since: done.at, planned: false, subject: subjectOf(process.id, done) }))),
  ];
  const told = usePlan(`who waits ${flow}${at ? " at a step" : ""}`, rows?.length ? { name: Math.max(8, longest(rows.map(({ name }) => name), 24)), customer: rows.some(({ customer }) => customer), worth: worthOf(things.find((thing) => worthOf(thing)) ?? null)?.label ?? "", says: rows.some(({ says }) => says) } : undefined, FIRST);
  const shape = JSON.stringify(told);
  const columns = useMemo(() => columnsFor(one, JSON.parse(shape) as Told, now, narrow), [one, shape, now, narrow]);
  const heads = useMemo(() => Object.fromEntries((steps ?? []).map((step) => [step.label, { tone: isStuck(step) ? "bad" as const : undefined, count: step.waiting + step.failed }])), [steps]);
  return (
    <Block list kind="file" title={noun ? upper(noun) : "Waiting"} actions={<Field label={what} hideLabel icon="search" type="search" placeholder={what} shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />}>
      <Table label="Who waits" of={asked} columns={columns} rows={rows} group={at ? undefined : stepOf} heads={heads} rowId={({ key }) => key} defaultSort={{ column: "since", desc: false }} onOpen={(key) => { const found = rows?.find((each) => each.key === key); if (found) open(found.subject); }} empty={q ? <Unmatched text={q} onClear={onClear} /> : <Empty kind="steps">{at ? "Nobody waits at this step" : "Nobody waits"}</Empty>} />
    </Block>
  );
}

/** What a step says of itself in the rail, kept for its wait. */
export type Around = { label: string; tag: boolean; jam: boolean; facts: string[]; acts: number; causes: number };
const factsOf = ({ waiting, late, failed, through, limit }: StepFile): (readonly [string, string])[] => [
  ...(late ? [["Late", `${say.count(late)} of ${say.count(waiting)}`] as const] : []),
  ...(failed && waiting ? [["Failed", say.count(failed)] as const] : []),
  ["Went through", say.count(through)],
  ...(limit ? [["Allowed", say.length(limit)] as const] : []),
];
const isJob = ({ on, kind }: StepFile) => (on ? on.startsWith("job:") && on.slice(4) : kind);
/** Who holds it, as a page that can be opened. */
const holderOf = ({ blocker }: StepFile): Subject | undefined => (!blocker ? undefined : blocker.kind === "worker" ? { is: "worker", name: blocker.name } : { is: "provider", name: blocker.host ?? blocker.name });
export const aroundOf = (step: StepFile): Around => ({ label: step.label, tag: isStuck(step), jam: isStuck(step), facts: factsOf(step).map(([name]) => name), acts: Number(Boolean(isJob(step))) + (isStuck(step) ? 1 + Number(step.blocker?.run !== undefined) : 0), causes: step.causes.length });
/** Those a person should look at: the ones that do not move, or else the ones where some gave up. */
export const loudOf = (steps: readonly StepFile[]) => { const stuck = steps.filter(isStuck); return stuck.length ? stuck : steps.filter(({ failed }) => failed > 0); };

/** One step: who is in its way, how many it holds, what those that gave up died of. */
export function StepAround({ step, place, now }: { step?: StepFile; place: Around; now: number }) {
  const job = step && isJob(step);
  const [stuck, holder] = [step !== undefined && isStuck(step), step && holderOf(step)];
  const { blocker } = step ?? {};
  const open = useOpen();
  const mayHand = useMay(["requeue"], stuck && blocker!.run && job ? { job, stands: "held" } : undefined)?.length === 1;
  const opens = [...(stuck && holder ? [{ says: blocker!.kind === "worker" ? "Open worker" : "Open provider", of: holder }] : []), ...(job ? [{ says: "Open queue", of: { is: "job", name: job } as const }] : [])];
  // One in the header, and the others in its menu.
  const [first, ...others] = mayHand ? [undefined, ...opens] : opens;
  return (
    <Block
      kind={step ? kindOf(step) : "queue"}
      tone={stuck ? "bad" : undefined}
      title={place.label || <Hole w={72} />}
      tag={stuck ? <Tag>{`Stuck ${say.since(blocker!.since, now)}`}</Tag> : !step && place.tag && <Hole w={104} as="tag" />}
      actions={!step ? place.acts > 0 && <Hole w={96} as="control" /> : mayHand ? <RunButton id={blocker!.run!} about={step.label} verb="requeue" on={{ job: job as string, stands: "held" }} kind="primary">Hand over</RunButton> : first && <ButtonLink render={<Go {...toOf(first.of)} />}>{first.says}</ButtonLink>}
      more={others.length > 0 && <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More for ${place.label}`} />}>{others.map(({ says, of }) => <MenuItem key={says} onSelect={() => open(of)}>{says}</MenuItem>)}</Menu>}
    >
      {place.jam ? <div className={css.top}>{stuck ? <Jam waiting={step!.waits.some(({ state }) => state === "held") ? step!.waiting - 1 : step!.waiting} kind={blocker!.kind} name={blocker!.name} why={blocker!.why} opens={whoIs(blocker!)} /> : <Jam />}</div> : null}
      <Measure value={step && say.count(step.waiting || step.failed)} label={step && !step.waiting && step.failed ? "failed here" : stuck ? "stuck" : "waiting"} aside={stuck && step!.oldest ? `oldest ${say.since(0, step!.oldest)}` : undefined} />
      {step ? <Pairs rows={factsOf(step)} /> : <Pairs waiting={place.facts} />}
      {place.causes > 0 && <Lines label="What they died of" waiting={step ? false : place.causes}>{step?.causes.map(({ why, count }, nth) => <Line key={why} nth={nth} name={why ? <Ident>{why}</Ident> : "No reason given"} figure={say.count(count)} />)}</Lines>}
    </Block>
  );
}
