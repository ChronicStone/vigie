import type { VisitFile, VisitStep } from "@server/api/visits.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { type Asked, Block, ButtonLink, columnsOf, type Columns, Empty, Hole, Ident, Measure, Pairs, State, Table, Tag } from "../kit/index.ts";
import css from "./flows.module.css";
import { came, kindOfKey } from "./seen.ts";

type Way = VisitStep["left"][number] & { id: string; step: string; share: number };
const row = columnsOf<Way>();
const COLUMNS = (whole: boolean): Columns<Way> => [
  row.accessor("label", { header: "Went to", cell: ({ row: { original } }) => <span title={original.key}>{original.label.includes("/") ? <Ident>{original.label}</Ident> : original.label}</span>, meta: { width: "minmax(160px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor("why", { header: "Because", cell: ({ row: { original } }) => original.why && <State tone={original.failed ? "bad" : "quiet"}>{original.why}</State>, meta: { width: "minmax(120px, 1fr)", phone: "under" } }),
  ...(whole ? [row.accessor("step", { header: "After", cell: (cell) => <span className={css.quiet}>{cell.getValue()}</span>, meta: { width: "minmax(110px, 0.6fr)", phone: false } })] : []),
  row.accessor("share", { header: "Of those", cell: (cell) => <span className={css.quiet}>{say.share(cell.getValue(), "short")}</span>, meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("count", { header: "Left", cell: (cell) => say.count(cell.getValue()), meta: { width: "80px", align: "end", phone: "72px" } }),
];

/** Where those went who went no further, after each step or after one. */
export function WhereTheyLeft({ asked, file, at }: { asked: Asked<unknown>; file?: VisitFile; at?: string }) {
  const rows = file?.steps.filter(({ name }) => !at || name === at).flatMap((step) => step.left.map((way): Way => ({ ...way, id: `${step.name} ${way.key} ${way.why}`, step: step.label, share: way.count / (step.reached || 1) })));
  return <Table label="Where they left" of={asked} columns={COLUMNS(!at)} rows={rows} rowId={({ id }) => id} defaultSort={{ column: "count", desc: true }} isBad={(one) => one.failed} empty={<Empty kind="steps">{file && !file.began ? "Nobody came in this period" : "Nobody left"}</Empty>} />;
}

/** The step they are lost at, or the one that was pressed: what part of them comes to it, and what part usually does. */
export function StepOfVisits({ file, step }: { file?: VisitFile; step?: VisitStep }) {
  const before = file && step ? file.steps[file.steps.indexOf(step) - 1] : undefined;
  const left = step?.left.reduce((sum, { count }) => sum + count, 0) ?? 0;
  const issue = step?.drop ? file?.issue : null;
  return (
    <Block kind={step ? kindOfKey(step.key) : "steps"} tone={step?.drop ? "bad" : undefined} title={step?.label ?? <Hole w={72} />} tag={step?.drop && <Tag>Drop</Tag>} footer={issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue })} />}>Open issue</ButtonLink>}>
      <Measure value={step && (step.share === null ? say.count(step.reached) : say.share(step.share))} label={step && (before ? `of those at ${before.label}` : "came to it")} aside={step?.usual != null ? `usually ${say.share(step.usual)}` : undefined} />
      {step && file ? <Pairs rows={[["Came", came(step.reached, file.follow)], left > 0 && ["Left", say.count(left)], step.here > 0 && ["Still here", say.count(step.here)]]} /> : <Pairs waiting={["Came", "Left"]} />}
    </Block>
  );
}
