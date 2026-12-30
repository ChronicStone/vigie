import type { ThingId } from "@server/api/process-board.ts";
import { flowsLastFn } from "@web/fns/processes.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, columnsOf, type Columns, Hole, Ident, Line, Lines, placesOf, Reached, type ReachedPlace, type ReachedStep, State, Table, Tag } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Nothing, since } from "../shell/nothing.tsx";
import css from "./flows.module.css";
import type { Seen } from "./seen.ts";

/** What the wait of a flow keeps of it. `lost`: how many are named under its steps, as `called`. */
export type Place = { title: string; isBad: boolean; steps: number | ReachedPlace[]; lost: number; called: string };
export const placeOf = ({ title, tag, steps }: Seen, lost: readonly Found[] = []): Place => ({ title, isBad: tag !== null, steps: placesOf(steps), lost: lost.length, called: lost.some(({ failed }) => failed) ? "Failed" : "Late" });
export const FIRST: Place = { title: "", isBad: true, steps: 5, lost: 0, called: "" };

const Said = ({ of }: { of?: Seen["said"] }) => <span className={css.said}>{of ? of.map(({ n, of: what }) => <span key={what}><b>{n}</b> {what}</span>) : <><Hole w={88} /><Hole w={88} /></>}</span>;

/** One flow, in full: at each step how many came day by day, and who stands there. */
export function FlowBlock({ flow, place }: { flow?: Seen; place: Place }) {
  const narrow = useNarrow();
  return (
    <Block kind="steps" tone={flow?.tag ? "bad" : undefined} title={flow?.title ?? (place.title || <Hole w={120} />)} tag={flow ? flow.tag && <Tag>{flow.tag}</Tag> : place.isBad && <Hole w={64} as="tag" />} link={flow && <Go {...toOf({ is: "flow", id: flow.id })} />} opens actions={!narrow && <Said of={flow?.said} />}>
      <Reached label={`Steps of ${place.title}`} ends={flow?.ends} steps={flow?.steps} waiting={place.steps} />
    </Block>
  );
}

/** Another one where something is wrong: its steps one under the other, then the first of those that are lost in it. */
export function LostBlock({ flow, place, lost, now }: { flow?: Seen; place: Place; lost?: Found[]; now: number }) {
  return (
    <Block kind="steps" tone={flow ? "bad" : undefined} title={flow?.title ?? place.title} tag={flow ? <Tag>{flow.tag}</Tag> : <Hole w={64} as="tag" />} link={flow && <Go {...toOf({ is: "flow", id: flow.id })} />} opens>
      <Reached as="rows" label={`Steps of ${place.title}`} ends={flow?.ends} steps={flow?.steps} waiting={place.steps} />
      {place.lost > 0 && <Lines label={place.called} headed={{ tone: lost && "bad", count: flow?.lost }} waiting={lost ? false : place.lost}>{lost?.map((one, nth) => <Line key={one.key} nth={nth} name={<Ident>{one.name}</Ident>} note={one.customer} figure={say.since(one.at, now)} to={subjectOf(one.process, one)} />)}</Lines>}
    </Block>
  );
}

/** How many squares the highest day of all of them has. */
const HIGH = 24;
/** One where all is well is one step: how many came to its end. */
export const healthyOf = ({ id, title, steps, done, underWay }: Seen): ReachedStep => ({ ...steps.at(-1)!, id, label: title, code: undefined, reached: done || underWay, unit: done || !underWay ? "finished" : "under way", held: undefined, half: undefined });
/** The flows where all is well, one row each: how many came to its end, day by day. */
export function HealthyBlock({ flows, places }: { flows?: Seen[]; places: readonly ReachedPlace[] }) {
  const open = useOpen();
  return (
    <Block kind="steps" title="Healthy" actions={<Count of={flows?.length} />}>
      <Reached as="rows" label="Healthy" high={Math.max(5, Math.floor(HIGH / places.length))} ends={flows?.[0]?.ends} steps={flows?.map(healthyOf)} waiting={places} onPick={(id) => open({ is: "flow", id })} />
    </Block>
  );
}

const Count = ({ of }: { of?: number }) => <span>{of === undefined ? <Hole w={16} /> : <b className={css.lit}>{say.count(of)}</b>}</span>;
/** Those nothing went through, and when something last did. */
export function QuietBlock({ flows, names, over, isAll }: { flows?: Seen[]; names: readonly string[]; /** For how long: "7 days". */ over: string; /** There are no others: the page has nothing else to say. */ isAll: boolean }) {
  const { env } = useScope();
  const last = useFn(flowsLastFn, { env }, { enabled: flows !== undefined, refetchInterval: false });
  const saidOf = (id: string) => { const at = last.data?.[id]; return last.isPending ? <Hole w={96} /> : at ? since(at) : at === 0 ? "30+ days ago" : undefined; };
  const lines = <Lines label="Quiet" waiting={flows ? false : names.length}>{flows?.map(({ id, title }, nth) => <Line key={id} nth={nth} name={title} state={<span className={css.quiet} title="Last ran">{saidOf(id)}</span>} to={{ is: "flow", id }} />)}</Lines>;
  return (
    <Block kind="steps" title={isAll ? "Flows" : "Quiet"} meta={isAll ? undefined : `nothing in ${over}`} actions={<Count of={flows?.length} />}>
      {isAll && flows ? <Nothing one="flow ran" part="flow" kind="steps" waiting={lines} page={lines} /> : lines}
    </Block>
  );
}

/** Its own page when the project describes such things, or else its road in this flow. */
export const subjectOf = (flow: string, { key, thing }: { key: string; thing: ThingId | null }): Subject => (thing ? { is: "entity", of: thing.entity, id: thing.id } : { is: "road", flow, id: key });
type Found = { process: string; title: string; key: string; name: string; customer: string; thing: ThingId | null; step: string; failed: boolean; at: number };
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
