import { useMemo } from "react";
import type { StatementPage, StatementRow, StatementRun } from "@server/api/statements.ts";
import { statementPageFn } from "@web/fns/statements.ts";
import { useScoped } from "@web/lib/api.ts";
import { averaged } from "@web/lib/bars.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { at, clock, length, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Among, Amount, Answer, Block, ButtonLink, Chart, ChartGroup, Code, columnsOf, CopyButton, Hole, Icon, Ident, Table, usePlan, Within, type Columns } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { titleOfStatement } from "./sql.ts";
import { queryOf, ran, readable, StatementTag, statementWrong } from "./statement.tsx";

/** As many lines as leave room for its traces. The whole of it is on its page. */
const MOST_LINES = 11;
type Plan = { lines: number; isCut: boolean };
const FIRST: Plan = { lines: 6, isCut: false };
/** So many letters stand on one line of the block: a longer line goes on under itself, and counts for two. */
const LETTERS = 50;
function cutOf(statement: string) {
  const all = readable(statement).split("\n");
  const kept: string[] = [];
  let lines = 0;
  for (const line of all) {
    const takes = Math.max(1, Math.ceil(line.length / LETTERS));
    if (kept.length && lines + takes > MOST_LINES) break;
    kept.push(line);
    lines += takes;
  }
  const isCut = kept.length < all.length;
  return { lines: Math.min(lines, MOST_LINES), isCut, text: `${kept.join("\n")}${isCut ? " \u2026" : ""}` };
}

/** The chosen query, all of it in one block: how long it takes among its own calls, when, what it says, and its slowest calls. */
export function QueryBeside({ row }: { row: StatementRow | undefined }) {
  const asked = useScoped(statementPageFn, { hash: row?.hash ?? "" }, { enabled: row !== undefined });
  return <Answer of={asked} waiting={<Read row={row} />}>{(page) => <Read row={row} page={page} />}</Answer>;
}

/** The list has its name, its state and its SQL already: they do not wait for the rest. */
function Read({ row, page }: { row: StatementRow | undefined; page?: StatementPage }) {
  const slim = useSlim();
  const one = page ?? row;
  const cut = one && cutOf(one.statement);
  const plan = usePlan("query beside", cut && { lines: cut.lines, isCut: cut.isCut }, FIRST);
  const its = one && <Go {...toOf(queryOf(one))} />;
  return (
    <Block
      list tone={one && statementWrong(one.fault) ? "bad" : undefined}
      title={one ? <Ident as="sql">{titleOfStatement(one)}</Ident> : <Hole w={180} />} link={its} tag={one && <StatementTag fault={one.fault} />}
      actions={page ? <Amount>{times(page.calls, "call")}</Amount> : <Hole w={56} />}
    >
      {page ? <Among name="Avg" value={page.each} p95={page.p95} most={Math.max(page.p95, page.list[0]?.took ?? 0)} format={ran} label={`${ran(page.each)} on average, ${ran(page.p95)} at p95`} /> : <Among waiting name="Avg" />}
      <Latency page={page} height={104 + 10 * (MOST_LINES - plan.lines)} />
      <Within title="SQL" actions={one && <>{plan.isCut && <ButtonLink kind="quiet" render={its!}>Show all</ButtonLink>}<CopyButton kind="quiet" text={one.statement} /></>}>
        {cut ? <Code lang="sql">{cut.text}</Code> : <Code lang="sql" waiting={plan.lines} />}
      </Within>
      <Within title="Slowest traces"><Traces runs={page?.list} fit={slim} /></Within>
    </Block>
  );
}

function Latency({ page, height }: { page: StatementPage | undefined; /** A short statement leaves it more. */ height: number }) {
  // Its last step goes on to now: a step may be a day, and its average is true before it is over.
  const drawn = { title: "Time of one call", kind: "steps", combine: "last", quiet: true, height } as const;
  const { from, to, custom } = useScope();
  const now = custom ? undefined : to;
  const by = page && averaged({ start: page.start, step: page.step, values: page.series.each, many: page.series.calls });
  return (
    <Within title="Latency" meta={by ? `avg per ${length(by.step)}` : <Hole w={72} />}>
      <ChartGroup period={[from, to]} now={now}>
        {by ? <Chart {...drawn} start={by.start} step={by.step} format={ran} series={[{ id: "each", label: "Avg", tone: 1, values: by.values, fill: true }]} /> : <Chart waiting {...drawn} />}
      </ChartGroup>
    </Within>
  );
}

/** To the second today, and the day before that. */
const When = ({ time }: { time: number }) => (at(time).includes(":") ? clock(time, "second") : at(time, "full"));
const run = columnsOf<StatementRun>();
const RUNS: Columns<StatementRun> = [
  run.accessor("trace", { header: "Trace", enableSorting: false, cell: (cell) => <Ident>{cell.getValue().slice(0, 8)}</Ident>, meta: { width: "104px", waits: "word", opens: true } }),
  run.accessor("at", { header: "At", enableSorting: false, cell: (cell) => <When time={cell.getValue()} />, meta: { width: "minmax(84px, 1fr)", quiet: true, waits: "word" } }),
  run.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => <strong><Amount>{ran(cell.getValue())}</Amount></strong>, meta: { width: "92px", align: "end" } }),
  run.display({ id: "open", header: "", cell: () => <Icon name="chevron" size={12} />, meta: { width: "44px", align: "end", waits: "nothing", opens: true } }),
];
/** It takes what is left of the block, and goes on under its edge. */
function Traces({ runs, fit }: { runs: readonly StatementRun[] | undefined; fit: boolean }) {
  const open = useOpen();
  // One trace may hold several of the slowest calls: it is there once, by its slowest.
  const rows = useMemo(() => runs && [...new Map(runs.toReversed().map((one) => [one.trace, one])).values()].toSorted((a, b) => b.took - a.took), [runs]);
  return <Table label="Slowest traces" bare dense fit={fit} most={fit ? 5 : undefined} columns={RUNS} rows={rows} rowId={({ trace }) => trace} onOpen={(id) => open({ is: "trace", id })} empty="No trace kept" />;
}
