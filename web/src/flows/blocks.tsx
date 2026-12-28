import type { ThingId } from "@server/api/process-board.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, columnsOf, type Columns, type Figure, Figures, type FigureToCome, Hole, Ident, MiniBars, Name, Reached, State, Table, Tag } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./flows.module.css";
import type { Seen } from "./seen.ts";

/** What the wait of a flow keeps of it: its names, and how loud it was. */
export type Place = { title: string; isBad: boolean; figures: FigureToCome[]; steps: string[] };
export const toCome = (figures: readonly Figure[]) => figures.map(({ id, label, trend }): FigureToCome => ({ id, label, ...(trend && { trend: true }) }));
export const placeOf = ({ title, isBad, figures, steps }: Seen): Place => ({ title, isBad, figures: isBad ? toCome(figures) : [], steps: steps.map(({ label }) => label) });
export const CALM: Place = { title: "", isBad: false, figures: [], steps: ["", "", ""] };
export const LOUD: Place = { title: "", isBad: true, figures: ["Under way", "Stuck", "Late", "Finished"].map((label) => ({ id: label, label, trend: true })), steps: ["", "", "", "", ""] };

const names = (steps: readonly string[]) => (steps.every(Boolean) ? steps : steps.length);
/** One flow in the list. The same drawing for all of them: tall under its figures when something is wrong, low with one line when nothing is. */
export function FlowBlock({ flow, place, half }: { flow?: Seen; place: Place; /** Another one stands beside it. */ half: boolean }) {
  const go = useGo();
  const { isBad } = place;
  const narrow = useNarrow();
  const link = flow && toOf({ is: "flow", id: flow.id });
  return (
    <Block
      span={half ? 6 : undefined}
      kind="steps"
      tone={flow && isBad ? "bad" : undefined}
      title={flow?.title ?? (place.title || <Hole w={120} />)}
      tag={isBad && (flow?.tag ? <Tag>{flow.tag.says}</Tag> : <Hole w={96} as="tag" />)}
      link={link && <Go {...link} />}
      meta={isBad ? undefined : (flow ? (narrow ? flow.said[0] : flow.said.join(", ")) : <Hole w={narrow ? 72 : 140} />)}
      actions={link && isBad && <ButtonLink render={<Go {...link} />}>Open</ButtonLink>}
    >
      {isBad && (flow ? <Figures label={flow.title} figures={flow.figures} /> : <Figures waiting label={place.title} figures={place.figures} />)}
      <Reached label={`Steps of ${place.title}`} as={half ? "rows" : "lanes"} high={isBad || half ? undefined : 12} ends={flow?.ends} steps={flow?.steps} waiting={names(place.steps)} onPick={link && ((step) => go(link.to, { at: step }))} />
    </Block>
  );
}

const row = columnsOf<Seen>();
const COLUMNS: Columns<Seen> = [
  row.accessor("title", { header: "Flow", cell: ({ row: { original } }) => <Name of={{ is: "flow", id: original.id, name: original.title }} plain />, meta: { width: "minmax(180px, 1fr)", waits: "name" } }),
  row.accessor((one) => one.steps.length, { id: "steps", header: "Steps", enableSorting: false, cell: ({ row: { original } }) => <MiniBars values={original.steps.map(({ reached }) => reached)} />, meta: { width: "120px", phone: false, waits: "bar" } }),
  row.accessor("began", { header: "Began", cell: (cell) => say.count(cell.getValue()), meta: { width: "96px", align: "end", phone: "80px" } }),
  row.accessor("done", { header: "Finished", cell: (cell) => say.count(cell.getValue()), meta: { width: "96px", align: "end", phone: "80px" } }),
];
/** Those nothing goes through now, when there are many. */
export function QuietFlows({ flows }: { flows?: Seen[] }) {
  const open = useOpen();
  return <Block kind="steps" title="Quiet" meta={flows && say.count(flows.length)}><Table label="Quiet flows" fit columns={COLUMNS} rows={flows} rowId={({ id }) => id} onOpen={(id) => open({ is: "flow", id })} empty="None" /></Block>;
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
