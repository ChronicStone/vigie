import { type ReactNode, useMemo } from "react";
import type { Cause } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { type Asked, Block, Button, ButtonLink, Code, type Columns, columnsOf, Hole, Ident, Line, Lines, Measure, MiniBars, Name, Read, Stack, StepArea, Table, Tag } from "../kit/index.ts";
import { useCanAct } from "../shell/act.tsx";
import css from "./list.module.css";
import { ManyButtons } from "./many.tsx";
import { Back } from "./run.tsx";
import { endedAt } from "./words.ts";

/** "receipts.email MAILBOX_FULL" is MAILBOX_FULL. */
export const codeOf = (cause: string) => cause.slice(cause.indexOf(" ") + 1);

const row = columnsOf<Cause>();
const ERROR = row.accessor("message", { header: "Error", cell: (cell) => <span className={css.lit} title={cell.getValue()}><Read as="error">{cell.getValue()}</Read></span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(140px, 1fr)", waits: "name" } });
const QUEUE = row.accessor("kind", { header: "Queue", cell: (cell) => <Name plain of={{ is: "job", name: cell.getValue() }} />, meta: { width: "minmax(210px, 1.2fr)", phone: "under", waits: "name" } });
const WHEN = (from: number) => row.accessor((one) => one.bars.join(), { id: "when", header: `${say.clock(from)} to now`, enableSorting: false, cell: ({ row: { original } }) => <MiniBars values={original.bars} bad={original.verdict.still} />, meta: { width: "116px", phone: false, roomy: true, waits: "bar" } });
const VERDICT = row.accessor((one) => one.verdict.says, { id: "verdict", header: "Would it work now", enableSorting: false, cell: ({ row: { original: { verdict } } }) => <span className={verdict.still ? css.lit : css.quiet}>{verdict.says}</span>, meta: { width: "136px", phone: false } });
const RUNS = row.accessor("runs", { header: "Runs", cell: (cell) => say.count(cell.getValue()), meta: { width: "64px", align: "end" } });

/** Runs that gave up, one line for each thing that went wrong. Its runs are in the rail. */
export function Causes({ asked, causes, whole, selected, onSelect, onOpen, empty }: { asked: Asked<unknown>; causes?: Cause[]; /** Of every queue. */ whole: boolean; selected?: string; onSelect: (id: string) => void; onOpen: (id: string) => void; empty: ReactNode }) {
  const { params: { from } } = useScope();
  const minute = Math.floor(from / 60_000) * 60_000;
  const columns = useMemo((): Columns<Cause> => [ERROR, ...(whole ? [QUEUE] : []), WHEN(minute), VERDICT, RUNS], [whole, minute]);
  return <Table label="Runs that gave up, by error" of={asked} columns={columns} rows={causes} rowId={({ id }) => id} selected={selected} onSelect={onSelect} onOpen={onOpen} empty={empty} />;
}

const FEW = 8;
/** One thing that went wrong: how often, whether it would work now, and the runs it stopped. Without it, the same blocks wait. */
export function CauseRail({ cause, kind, q, onAll, onClose }: { cause?: Cause; kind?: string; q?: string; onAll?: () => void; /** Back to what is around the queue. */ onClose?: () => void }) {
  // Looking for a name shows some of them, and this would run all of them.
  const again = useCanAct() && !q;
  const asked = useScoped(runListFn, { state: "failed", ...(kind && { kind }), ...(q && { q }), cause: cause?.id ?? "" }, { enabled: cause !== undefined });
  const rows = asked.data?.rows.filter((run) => run.cause === cause?.id);
  return (
    <>
      <Block
        kind="issue"
        tone={cause?.verdict.still && "bad"}
        title={cause ? <Ident>{codeOf(cause.id)}</Ident> : <Hole w={132} />}
        tag={cause?.verdict.says && <Tag tone={cause.verdict.still ? "bad" : "quiet"}>{cause.verdict.says}</Tag>}
        actions={<>{cause?.issue && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "issue", id: cause.issue })} />}>Open issue</ButtonLink>}<Back onClose={onClose} /></>}
        footer={again && (!cause ? <Hole w={92} as="control" /> : <ManyButtons main="first" verbs={["requeue", "ignore"]} count={cause.runs} which={{ filter: { state: "failed", kind: cause.kind, cause: cause.id } }} />)}
      >
        <Measure {...(cause && say.read(say.times(cause.runs, "run")))} aside={cause && rows?.[0] ? `last ${say.ago(rows[0].at)}` : undefined} />
        <StepArea waiting={!cause} values={cause?.bars} />
      </Block>
      <Block kind="logs" title="Error">{cause ? <Stack>{cause.message}</Stack> : <Code lang="text" waiting={1} />}</Block>
      <Block kind="run" title="Runs" meta={cause && say.count(cause.runs)} actions={cause && cause.runs > FEW && <Button kind="quiet" onClick={onAll}>{`All ${say.count(cause.runs)}`}</Button>}>
        <Lines label="Its runs" waiting={!rows}>{rows?.slice(0, FEW).map((run, nth) => <Line key={`${run.id} ${run.at}`} nth={nth} to={{ is: "run", id: run.id, trace: run.trace }} name={run.said ? run.about : <Ident>{run.about || run.id}</Ident>} note={run.customer} figure={endedAt(run.at)} />)}</Lines>
      </Block>
    </>
  );
}
