import { useMemo } from "react";
import type { VisitFile, VisitStep } from "@server/api/visits.ts";
import { processFileFn } from "@web/fns/processes.ts";
import * as say from "@web/lib/say.ts";
import { type Asked, Block, columnsOf, type Columns, Compared, Empty, type GroupHead, Ident, State, Table, usePlan } from "../kit/index.ts";
import { useBefore } from "../shell/before.ts";
import { Nothing } from "../shell/nothing.tsx";

type Way = VisitStep["left"][number] & { id: string; step: string; /** Of those that came to the step. */ share: number; /** Of the most that went one way. */ part: number };
const row = columnsOf<Way>();
/** `why`: at least one of them says why it went. */
const columnsFor = (why: boolean): Columns<Way> => [
  row.accessor("label", { header: "Went to", cell: ({ row: { original } }) => <span title={original.key}>{original.label.includes("/") ? <Ident>{original.label}</Ident> : original.label}</span>, meta: { width: "minmax(160px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(why ? [row.accessor("why", { header: "Because", cell: ({ row: { original } }) => original.why && <State tone={original.failed ? "bad" : "quiet"}>{original.why}</State>, meta: { width: "minmax(120px, 1fr)", phone: "under" as const } })] : []),
  row.accessor("share", { header: "Of those", cell: (cell) => say.share(cell.getValue(), "short"), meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("count", { header: "Left", cell: ({ row: { original: { count, part } } }) => <Compared share={part}>{say.count(count)}</Compared>, meta: { width: "272px", align: "end", phone: "72px", waits: "compared" } }),
];
const stepOf = ({ step }: Way) => `After ${step}`;

function waysOf({ steps: all }: VisitFile, at?: string) {
  const steps = all.filter(({ name }) => !at || name === at);
  const most = Math.max(1, ...steps.flatMap(({ left }) => left.map(({ count }) => count)));
  return steps.flatMap((step) => step.left.map((way): Way => ({ ...way, id: `${step.name} ${way.key} ${way.why}`, step: step.label, share: way.count / (step.reached || 1), part: way.count / most })));
}

/** Where those went who went no further, after each step or after one, and what part of them usually goes on. */
export function WhereTheyLeft({ asked, file, at }: { asked: Asked<unknown>; file?: VisitFile; at?: string }) {
  const rows = file && waysOf(file, at);
  const nobody = file?.began === 0;
  const before = useBefore(processFileFn, { id: file?.id ?? "" }, { part: "event", isEmpty: nobody });
  const past = before?.data.visits;
  const why = usePlan("where they left", rows && { why: rows.some((one) => one.why) }, { why: false }).why;
  const columns = useMemo(() => columnsFor(why), [why]);
  const heads = Object.fromEntries((file?.steps ?? []).map((step, i, all): [string, GroupHead] => {
    const next = all[i + 1];
    return [`After ${step.label}`, { tone: next?.drop ? "bad" : "new", count: step.left.reduce((sum, { count }) => sum + count, 0), note: next?.usual != null && next.share !== null ? `${say.share(next.share)} went on, usually ${say.share(next.usual)}` : step.here ? `${say.count(step.here)} still here` : undefined }];
  }));
  return <Block list kind="person" title="Left"><Table low label="Where they left" of={asked} columns={columns} rows={rows} group={stepOf} heads={heads} rowId={({ id }) => id} before={before && past && { rows: waysOf(past, at), says: before.says }} empty={nobody ? <Nothing one="visit" part="event" kind="steps" /> : <Empty kind="steps">Nobody left</Empty>} /></Block>;
}
