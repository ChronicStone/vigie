import { useMemo } from "react";
import { dropSavedViewFn } from "@web/fns/explore.ts";
import { exploreAskFn, exploreKeptFn, sqlTablesFn } from "@web/fns/explore-page.ts";
import { useAct, useFn, useScoped } from "@web/lib/api.ts";
import { Block, Button, Code, type Columns, columnsOf, copyText, IconButton, Ident, Line, Lines, Read, Select, Table, toast, Trend } from "../kit/index.ts";
import { Metrics } from "./made.tsx";
import { type Asking, NOTHING } from "./search.ts";
import { refused } from "../shell/refused.ts";

/** The question as SQL. `lines`: as many as are to come. */
export function CodeBlock({ sql, lines }: { sql: string | undefined; lines: number }) {
  return <Block kind="database" title="SQL" actions={<Button kind="quiet" onClick={() => sql && copyText(sql)}>Copy</Button>}>{sql === undefined ? <Code lang="sql" waiting={lines} /> : <Code lang="sql">{sql}</Code>}</Block>;
}

type Suggested = Awaited<ReturnType<typeof exploreAskFn>>[number];
type Saved = Awaited<ReturnType<typeof exploreKeptFn>>["saved"][number];
const [question, saved] = [columnsOf<Suggested>(), columnsOf<Saved>()];
const ASK: Columns<Suggested> = [
  question.accessor("title", { header: "Question", cell: ({ getValue }) => <>{getValue()}</>, meta: { width: "minmax(0, 1fr)" } }),
  question.display({ id: "curve", header: "Curve", cell: ({ row: { original: { values } } }) => <Trend values={values} />, meta: { width: "96px", phone: "96px", waits: "nothing" } }),
];
const SAVED: Columns<Saved> = [saved.accessor("name", { header: "Name", cell: ({ getValue }) => <>{getValue()}</>, meta: { width: "minmax(0, 1fr)" } })];
const asked = (at: string): Asking => { try { return JSON.parse(at) as Asking; } catch { return {}; } };

/** Where to go from here: questions this project can answer, each with its curve, the metrics people made, and what they saved. */
export function Questions({ hasMetrics = false, onAsk }: { hasMetrics?: boolean; onAsk: (next: Asking) => void }) {
  const suggested = useScoped(exploreAskFn, {}, { refetchInterval: false, staleTime: 60_000 });
  const kept = useFn(exploreKeptFn, undefined, { refetchInterval: false });
  const drop = useAct(dropSavedViewFn);
  const all = kept.data?.saved;
  const take = (next: Asking) => onAsk({ ...NOTHING, ...next });
  return (
    <>
      {suggested.data?.length !== 0 && <Block kind="find" title="Ask"><Table label="Ask" fit bare tall columns={ASK} rows={suggested.data} rowId={({ title }) => title} onOpen={(title) => { const one = suggested.data?.find((each) => each.title === title); if (one) take({ ask: one.ask }); }} of={suggested} empty={null} /></Block>}
      {hasMetrics && <Metrics onAsk={take} />}
      {all && all.length > 0 && (
        <Block kind="boards" title="Saved" meta={String(all.length)}>
          <Table label="Saved" fit bare columns={SAVED} rows={all} rowId={({ id }) => id} onOpen={(id) => take(asked(all.find((one) => one.id === id)!.at))} empty={null} actions={({ id, name }) => (id.startsWith("code:") ? null : <IconButton kind="quiet" icon="close" label={`Delete ${name}`} onClick={() => drop.mutate({ id }, { onSuccess: () => toast(`${name} deleted`), onError: refused })} />)} />
        </Block>
      )}
    </>
  );
}

/** `LowCardinality(String)` holds a String, and `DateTime64(9)` a DateTime64: how it is stored is of no use to who asks. */
const typeIn = (type: string): string => {
  const [, held] = /^(?:LowCardinality|Nullable|SimpleAggregateFunction\([^,]+,)[( ]*(.+)\)$/.exec(type) ?? [];
  return held ? typeIn(held) : type.replace(/\(.*$/, "");
};
/** What SQL may read: the columns of one table, the one that is being asked first. Each says what it holds. Pressing one writes it where the cursor is. */
export function Tables({ sql, table: chosen, onTable, onWrite }: { sql: string | undefined; table: string | undefined; onTable: (table: string) => void; onWrite: (word: string) => void }) {
  const { data } = useFn(sqlTablesFn, undefined, { staleTime: 300_000, refetchInterval: false });
  const names = useMemo(() => Object.keys(data ?? {}), [data]);
  const written = useMemo(() => /\bfrom\s+(\w+)/i.exec(sql ?? "")?.[1], [sql]);
  const table = chosen ?? (written && names.includes(written) ? written : names[0]);
  return (
    <Block kind="database" title="Table" actions={table && <Select label="Table" hideLabel options={names.map((name) => ({ value: name, label: name }))} value={table} onChange={onTable} />}>
      <Lines label="Columns" waiting={!data || !table}>{table && data?.[table]?.map(({ name, type }, i) => <Line key={name} nth={i} name={<Ident as="column">{name}</Ident>} figure={type ? <span title={type}><Read as="type">{typeIn(type)}</Read></span> : undefined} onPress={() => onWrite(name)} />)}</Lines>
    </Block>
  );
}
