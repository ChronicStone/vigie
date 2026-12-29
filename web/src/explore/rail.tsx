import { lazy, Suspense, useMemo } from "react";
import { dropSavedViewFn } from "@web/fns/explore.ts";
import { exploreAskFn, exploreKeptFn, madeMetricsFn, sqlTablesFn } from "@web/fns/explore-page.ts";
import { useAct, useFn, useScoped } from "@web/lib/api.ts";
import { Block, type Columns, columnsOf, Hole, IconButton, Ident, Line, Lines, Select, Sheet, type Span, Table, toast, Trend, usePlan } from "../kit/index.ts";
import { type Asking, NOTHING } from "./search.ts";
import { refused } from "../shell/refused.ts";
import css from "./explore.module.css";

/** Few projects made one. */
const Metrics = lazy(async () => ({ default: (await import("./made.tsx")).Metrics }));

type Suggested = Awaited<ReturnType<typeof exploreAskFn>>[number];
type Saved = Awaited<ReturnType<typeof exploreKeptFn>>["saved"][number];
const [question, saved] = [columnsOf<Suggested>(), columnsOf<Saved>()];
const ASK: Columns<Suggested> = [
  question.accessor("title", { header: "Question", cell: ({ getValue }) => <>{getValue()}</>, meta: { width: "minmax(0, 1fr)" } }),
  question.display({ id: "curve", header: "Curve", cell: ({ row: { original: { values } } }) => <Trend values={values} />, meta: { width: "96px", phone: "96px", waits: "nothing" } }),
];
const SAVED: Columns<Saved> = [saved.accessor("name", { header: "Name", cell: ({ getValue }) => <>{getValue()}</>, meta: { width: "minmax(0, 1fr)" } })];
const asked = (at: string): Asking => { try { return JSON.parse(at) as Asking; } catch { return {}; } };

/** Where to go from here: questions this project can answer, each with its curve, the metrics people made, and what they saved. `isWide`: side by side under the page, with the metrics. SQL has the others, in its rail. */
export function Questions({ isWide = false, onAsk }: { isWide?: boolean; onAsk: (next: Asking) => void }) {
  const suggested = useScoped(exploreAskFn, {}, { refetchInterval: false, staleTime: 60_000 });
  const kept = useFn(exploreKeptFn, undefined, { refetchInterval: false });
  const made = useFn(madeMetricsFn, undefined, { refetchInterval: false, enabled: isWide }).data;
  const drop = useAct(dropSavedViewFn);
  const all = kept.data?.saved;
  const take = (next: Asking) => onAsk({ ...NOTHING, ...next });
  const lists = [suggested.data?.length !== 0, made?.length, all?.length].filter(Boolean).length;
  const span = usePlan("questions of explore", isWide && made && all ? SPANS[lists] : undefined, 12);
  const blocks = (
    <>
      {suggested.data?.length !== 0 && <Block span={isWide ? span : undefined} kind="find" title="Ask"><Table label="Ask" fit bare tall columns={ASK} rows={suggested.data} rowId={({ title }) => title} onOpen={(title) => { const one = suggested.data?.find((each) => each.title === title); if (one) take({ ask: one.ask }); }} of={suggested} empty={null} /></Block>}
      {made && made.length > 0 && <Suspense><Metrics span={span} all={made} onAsk={take} /></Suspense>}
      {all && all.length > 0 && (
        <Block span={isWide ? span : undefined} kind="boards" title="Saved" meta={String(all.length)}>
          <Table label="Saved" fit bare columns={SAVED} rows={all} rowId={({ id }) => id} onOpen={(id) => take(asked(all.find((one) => one.id === id)!.at))} empty={null} actions={({ id, name }) => (id.startsWith("code:") ? null : <IconButton kind="quiet" icon="close" label={`Delete ${name}`} onClick={() => drop.mutate({ id }, { onSuccess: () => toast(`${name} deleted`), onError: refused })} />)} />
        </Block>
      )}
    </>
  );
  return isWide ? <Sheet>{blocks}</Sheet> : blocks;
}
const SPANS: readonly Span[] = [12, 12, 6, 4];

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
  const table = chosen ?? (sql === undefined ? undefined : written && names.includes(written) ? written : names[0]);
  return (
    <Block kind="database" title="Table" actions={!table ? <Hole w={94} as="control" /> : <Select label="Table" hideLabel options={names.map((name) => ({ value: name, label: name }))} value={table} onChange={onTable} />}>
      <Lines label="Columns" waiting={!data || !table}>{table && data?.[table]?.map(({ name, type }, i) => <Line key={name} nth={i} name={<Ident as="column">{name}</Ident>} figure={type ? <span className={css.muted} title={type}><Ident>{typeIn(type)}</Ident></span> : undefined} onPress={() => onWrite(name)} />)}</Lines>
    </Block>
  );
}
