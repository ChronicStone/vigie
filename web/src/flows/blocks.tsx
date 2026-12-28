import type { ThingId } from "@server/api/process-board.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, columnsOf, type Columns, Hole, Ident, Line, Lines, Reached, type Span, State, Table, Tag } from "../kit/index.ts";
import css from "./flows.module.css";
import type { Seen } from "./seen.ts";

/** What the wait of a flow keeps of it. `lost`: how many are named under its steps, as `called`. */
export type Place = { title: string; isBad: boolean; steps: string[]; lost: number; called: string };
export const placeOf = ({ title, tag, steps }: Seen, lost: readonly Found[] = []): Place => ({ title, isBad: tag !== null, steps: steps.map(({ label }) => label), lost: lost.length, called: lost.some(({ failed }) => failed) ? "Failed" : "Late" });
export const FIRST: Place = { title: "", isBad: true, steps: ["", "", "", "", ""], lost: 0, called: "" };

export const namesOf = (steps: readonly string[]) => (steps.every(Boolean) ? steps : steps.length);
export const Said = ({ of }: { of?: Seen["said"] }) => <span className={css.said}>{of ? of.map(({ n, of: what }) => <span key={what}><b>{n}</b> {what}</span>) : <><Hole w={88} /><Hole w={88} /></>}</span>;

/** One flow, in full: at each step how many came day by day, and who stands there. */
export function FlowBlock({ flow, place }: { flow?: Seen; place: Place }) {
  return (
    <Block kind="steps" tone={flow?.tag ? "bad" : undefined} title={flow?.title ?? (place.title || <Hole w={120} />)} tag={flow ? flow.tag && <Tag>{flow.tag}</Tag> : place.isBad && <Hole w={64} as="tag" />} link={flow && <Go {...toOf({ is: "flow", id: flow.id })} />} opens actions={<Said of={flow?.said} />}>
      <Reached label={`Steps of ${place.title}`} ends={flow?.ends} steps={flow?.steps} waiting={namesOf(place.steps)} />
    </Block>
  );
}

/** Another one where something is wrong: its steps one under the other, then the first of those that are lost in it. */
export function LostBlock({ flow, place, lost, now }: { flow?: Seen; place: Place; lost?: Found[]; now: number }) {
  return (
    <Block kind="steps" tone={flow ? "bad" : undefined} title={flow?.title ?? place.title} tag={flow ? <Tag>{flow.tag}</Tag> : <Hole w={64} as="tag" />} link={flow && <Go {...toOf({ is: "flow", id: flow.id })} />} opens>
      <Reached as="rows" label={`Steps of ${place.title}`} ends={flow?.ends} steps={flow?.steps} waiting={namesOf(place.steps)} />
      {place.lost > 0 && <Lines label={place.called} headed={{ tone: lost && "bad", count: flow?.lost }} waiting={lost ? false : place.lost}>{lost?.map((one, nth) => <Line key={one.key} nth={nth} name={<Ident>{one.name}</Ident>} note={one.customer} figure={say.since(one.at, now)} to={subjectOf(one.process, one)} />)}</Lines>}
    </Block>
  );
}

/** How many squares the highest day of all of them has. */
const HIGH = 24;
/** The flows where all is well, one row each: how many came to its end, day by day. */
export function HealthyBlock({ flows, names, span }: { flows?: Seen[]; names: readonly string[]; span?: Span }) {
  const open = useOpen();
  const rows = flows?.map(({ id, title, steps, done, underWay }) => { const last = steps.at(-1)!; return { ...last, id, label: title, reached: done || underWay, unit: done || !underWay ? "finished" : "under way", held: undefined, half: undefined }; });
  return (
    <Block span={span} kind="steps" title="Healthy" actions={<Count of={flows?.length} />}>
      <Reached as="rows" label="Healthy" high={Math.max(5, Math.floor(HIGH / names.length))} ends={flows?.[0]?.ends} steps={rows} waiting={names} onPick={(id) => open({ is: "flow", id })} />
    </Block>
  );
}

const Count = ({ of }: { of?: number }) => <span>{of === undefined ? <Hole w={16} /> : <b className={css.lit}>{say.count(of)}</b>}</span>;
/** Those nothing went through. */
export function QuietBlock({ flows, names, span, over }: { flows?: Seen[]; names: readonly string[]; span?: Span; /** For how long: "7 days". */ over: string }) {
  return (
    <Block span={span} kind="steps" title="Quiet" meta={`nothing in ${over}`} actions={<Count of={flows?.length} />}>
      <Lines label="Quiet" waiting={flows ? false : names.length}>{flows?.map(({ id, title }, nth) => <Line key={id} nth={nth} name={title} to={{ is: "flow", id }} />)}</Lines>
    </Block>
  );
}

/** Its own page when the project describes such things, or else its road in this flow. */
export const subjectOf = (flow: string, { key, thing }: { key: string; thing: ThingId | null }): Subject => (thing ? { is: "entity", of: thing.entity, id: thing.id } : { is: "road", flow, id: key });
export type Found = { process: string; title: string; key: string; name: string; customer: string; thing: ThingId | null; step: string; failed: boolean; at: number };
const found = columnsOf<Found>();
const FOUND: Columns<Found> = [
  found.accessor("name", { header: "Name", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(150px, 0.8fr)" } }),
  found.accessor("title", { header: "Flow", cell: (cell) => <span className={css.quiet}>{cell.getValue()}</span>, meta: { width: "minmax(110px, 0.6fr)", phone: false } }),
  found.accessor("customer", { header: "Customer", meta: { width: "minmax(150px, 1fr)", phone: false } }),
  found.accessor("step", { header: "Where it is", cell: ({ row: { original } }) => (original.step ? <State tone={original.failed ? "bad" : "quiet"}>{original.failed ? `Failed at ${original.step}` : original.step}</State> : <State tone="good">Finished</State>), meta: { width: "minmax(130px, 200px)" } }),
  found.accessor("at", { header: "Since", cell: (cell) => <span className={css.quiet}>{say.ago(cell.getValue())}</span>, meta: { width: "96px", align: "end", phone: false } }),
];
/** The orders that carry what was typed, in any flow. */
export function FoundBlock({ rows }: { rows: Found[] }) {
  const open = useOpen();
  const idOf = ({ process, key }: Found) => `${process} ${key}`;
  return <Block kind="find" title="Found" meta={say.count(rows.length)}><Table label="Found" fit columns={FOUND} rows={rows} rowId={idOf} onOpen={(id) => { const one = rows.find((each) => idOf(each) === id); if (one) open(subjectOf(one.process, one)); }} empty="None" /></Block>;
}
