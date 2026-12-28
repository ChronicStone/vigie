import { useDeferredValue, useMemo } from "react";
import type { Seen } from "@server/definitions/one.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import { thingListFn } from "@web/fns/definitions.ts";
import { useScoped } from "@web/lib/api.ts";
import { type Layouts, useBriefs, useLayouts } from "@web/lib/definitions.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { written } from "@web/lib/write.ts";
import { useBefore } from "@web/shell/before.ts";
import { PageName } from "@web/shell/bar.tsx";
import { Find } from "@web/shell/find.tsx";
import { Nothing, setting } from "@web/shell/nothing.tsx";
import { Block, type Columns, columnsOf, Hole, Ident, Note, Pages, PagesToCome, State, Table, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { Thing } from "./named.tsx";
import { spoken } from "./order.ts";
import css from "./definitions.module.css";

const NONE: { entity: string; id: string }[] = [];
type Row = Omit<Seen, "broke" | "failing"> & { held: boolean; /** The step it did not pass. */ at: string | null; name: string; facts?: ShownFact[]; waiting: boolean };
const row = columnsOf<Row>();
type Fact = Layouts["entities"][string]["facts"][number];
/** A number needs little room and a name needs all it can get. What nothing says the kind of is a word. */
const ROOM: Partial<Record<NonNullable<Fact["kind"]>, string>> = { money: "120px", number: "110px", duration: "110px", flag: "90px" };
const WORD = "130px";
const NUMBERS = new Set<Fact["kind"]>(["money", "number", "duration"]);

/** With little room they go: without a word beside them they say little, and they are on its page. */
const BARE = new Set<Fact["kind"]>(["number", "flag"]);
/** The longest word first, it is a name. Then the other words, what is counted, and yes or no. An hour is on its page: the list says when it was last there. */
const rankOf = (kind: Fact["kind"]) => (kind === "flag" ? 3 : kind === "money" ? 1 : NUMBERS.has(kind) ? 2 : 0);
const kindBy = (values: readonly (string | number | boolean)[]): Fact["kind"] => (!values.length ? undefined : values.every((value) => typeof value === "number") ? "number" : values.every((value) => typeof value === "boolean") ? "flag" : values.every((value) => /^\d{4}-\d\d-\d\dT/.test(String(value))) ? "time" : undefined);

/** What the wait keeps of a list: how many letters each fact takes at most, whether something went wrong with one of them, and whether something is said under it. */
type Plan = { title: string; letters: number[]; /** Of what kind each is, by its values when the project does not say. */ kinds: Fact["kind"][]; wrong: boolean; foot: boolean };
const lettersOf = (rows: readonly Row[], i: number) => Math.max(0, ...rows.flatMap(({ facts }) => facts?.[i] ?? []).map(({ value }) => (typeof value === "string" ? value.length : 0)));

const saysOf = (fact: ShownFact) => (fact.hidden ? "Hidden" : written(fact.value, fact));
const isWrong = ({ failed, held }: Row) => held || failed > 0;
const wrongOf = ({ failed, held, at }: Row) => at ?? (held ? "Blocked" : failed ? `${say.count(failed)} failed` : "");
/** Without a column over it a bare number, an hour or a yes is of nothing. */
const speaks = ({ value, kind, unit, hidden }: ShownFact) => !hidden && value !== null && value !== "" && kind !== "flag" && kind !== "time" && typeof value !== "boolean" && (kind === "money" || kind === "duration" || unit !== undefined || typeof value !== "number") && !/^\d{4}-\d\d-\d\dT/.test(String(value));
/** One line for a phone: "Failed at Receipt, €412.60, Packed". */
const lineOf = (one: Row, order: readonly number[]) => [one.at ? `${one.held ? "Blocked" : "Failed"} at ${one.at}` : wrongOf(one), ...((one.facts && order.flatMap((i) => one.facts?.[i] ?? []).filter(speaks).map(saysOf)) ?? [say.times(one.events, "event")])].filter(Boolean).join(", ");

/** "Order 7788" under Order is 7788. */
const shortOf = (name: string, one: string) => (name.startsWith(`${one} `) && name.length > one.length + 1 ? name.slice(one.length + 1) : name);

/** What the code says to know of one at a glance, then what Vigie knows: where it stopped, and when it was last spoken of. `sorts`: all of them are here. */
function columnsFor(one: string, facts: readonly Fact[], { letters, kinds, wrong }: Plan, sorts: boolean, narrow: boolean, slim: boolean): Columns<Row> {
  const enableSorting = sorts;
  const shown = facts
    .map(({ label, kind }, i) => ({ label, kind: kind ?? kinds[i], i }))
    .filter(({ kind }) => kind !== "time" && !(slim && BARE.has(kind)))
    .toSorted((a, b) => rankOf(a.kind) - rankOf(b.kind) || (letters[b.i] ?? 0) - (letters[a.i] ?? 0));
  const name = row.accessor("name", { header: one, enableSorting, cell: ({ row: { original } }) => { const called = original.name === original.id ? <Ident>{original.name}</Ident> : <b className={css.name}>{shortOf(original.name, one)}</b>; return narrow && isWrong(original) ? <State tone="bad">{called}</State> : called; }, meta: { width: !narrow && shown.some(({ kind }) => !rankOf(kind)) ? (slim ? "112px" : WORD) : "minmax(140px, 1fr)", waits: "name" } });
  const last = row.accessor("last", { header: "Last", cell: (cell) => <span className={css.quiet}>{say.ago(cell.getValue()).replace(" ago", "")}</span>, meta: { width: "100px", align: "end", phone: "100px" } });
  const order = shown.map(({ i }) => i);
  if (narrow) return [name, row.accessor((one) => lineOf(one, order), { id: "line", header: "Line", cell: ({ row: { original } }) => (original.waiting ? <Hole w={140} /> : lineOf(original, order)), meta: { width: "1fr", phone: "under", waits: "name" } }), last];
  return [
    name,
    ...shown.map(({ label, kind, i }, nth) => row.accessor(({ facts: said }) => said?.[i]?.value ?? "", { id: `fact ${label}`, header: label, enableSorting, cell: ({ row: { original: { facts: said, waiting }, index } }) => {
      const fact = said?.[i];
      if (!fact) return waiting ? <Hole w={`${40 + ((index * 23 + i * 31) % 37)}%`} /> : "–";
      return <span className={nth === 0 ? css.lit : kind === "money" ? css.name : css.quiet}>{fact.thing && !fact.hidden ? <Thing {...fact.thing} /> : saysOf(fact)}</span>;
    }, meta: { width: nth === 0 && !rankOf(kind) ? "minmax(160px, 1fr)" : (kind && ROOM[kind]) || WORD, ...(kind && NUMBERS.has(kind) && { align: "end" as const }) } })),
    ...(facts.length ? [] : [row.accessor("events", { header: "Events", enableSorting, cell: (cell) => <span className={css.quiet}>{say.count(cell.getValue())}</span>, meta: { width: "110px", align: "end" } })]),
    // Only when something did: a column where nothing is written takes the room of a name.
    ...(wrong ? [row.accessor(wrongOf, { id: "failed", header: "Failed at", enableSorting, cell: ({ row: { original } }) => isWrong(original) && <State tone="bad">{wrongOf(original)}</State>, meta: { width: slim ? "140px" : "200px" } })] : []),
    last,
  ];
}

/** Every one of these that the app spoke of in the period, or the ones that are looked for, whenever that was. */
export function ThingList({ entity, q = "", page = 1, onPage, onClear }: { entity: string; q?: string; page?: number; onPage: (page: number) => void; onClear: () => void }) {
  const { layouts } = useLayouts();
  const open = useOpen();
  const [narrow, slim] = [useNarrow(), useSlim()];
  const { params } = useScope();
  const wanted = useDeferredValue(q.trim());
  const listed = useScoped(thingListFn, { entity, page: page - 1 });
  // The app says their names, so those are looked for here, in more of them than one page has.
  const latest = useScoped(thingListFn, { entity }, { enabled: wanted !== "" });
  const lately = latest.data && wanted ? latest : listed;
  const found = useScoped(thingListFn, { entity, q: wanted }, { enabled: wanted !== "" });
  const settled = found.isSuccess && !found.isPlaceholderData && wanted === q.trim();
  const known = layouts.entities[entity];
  const title = known?.title ?? spoken(entity);
  const one = spoken(entity).toLowerCase();
  const openOne = (id: string) => open({ is: "entity", of: entity, id });
  const sentAs = known?.ids.find((id) => typeof id === "string" && /^\w+\.\w+$/.test(id)) as string | undefined;
  const words = wanted.toLowerCase();
  const all = useMemo(() => (words && settled ? [...new Map([...found.data.rows, ...(lately.data?.rows ?? [])].map((one) => [one.id, one])).values()] : lately.data?.rows), [words, settled, found.data, lately.data]);
  const ofThese = useMemo(() => new Set(settled ? found.data.rows.map(({ id }) => id) : []), [settled, found.data]);
  const briefs = useBriefs(all?.map(({ id }) => ({ entity, id })) ?? NONE, Boolean(known?.load && known.facts.length));
  // The list does not wait for the app: names take the place of ids when it answers.
  const every = all?.map((one): Row => ({ ...one, name: one.id, waiting: briefs.waitsFor({ entity, id: one.id }), ...briefs.of({ entity, id: one.id }) }));
  const rows = words ? every?.filter((one) => ofThese.has(one.id) || `${one.id} ${one.name} ${(one.facts ?? []).filter(({ hidden }) => !hidden).map(saysOf).join(" ")}`.toLowerCase().includes(words)) : every;
  // When it does not, a column of dashes says nothing.
  const isSilent = Boolean(known?.load) && every !== undefined && every.length > 0 && every.every(({ facts, waiting }) => !facts && !waiting);
  const facts = known?.load && !isSilent ? known.facts : undefined;
  const answer = (wanted ? found : listed).data;
  const total = answer?.of ?? 0;
  // On every page of the list, or its columns would move from one to the next.
  const isBroken = (listed.data?.failing ?? 0) > 0 || Boolean(every?.some(isWrong));
  const before = useBefore(thingListFn, { entity, page: 0 }, { part: "thing", entity, isEmpty: !wanted && listed.data?.rows.length === 0 });
  const plan = usePlan<Plan>(`list of ${entity}`, every?.length && (!known?.load || every.some(({ facts, waiting }) => facts || !waiting)) ? { title, letters: (facts ?? []).map((_, i) => lettersOf(every, i)), kinds: (facts ?? []).map(({ kind }, i) => kind ?? kindBy(every.flatMap(({ facts }) => facts?.[i]?.value ?? []))), wrong: isBroken, foot: total > 0 } : undefined, { title, letters: [], kinds: [], wrong: false, foot: false });
  const called = known?.title ?? plan.title;
  const shape = JSON.stringify({ ...plan, wrong: answer ? isBroken : plan.wrong });
  const sorts = !answer || answer.rows.length >= total;
  const columns = useMemo(() => columnsFor(spoken(entity), facts ?? [], JSON.parse(shape) as Plan, sorts, narrow, slim), [entity, facts, shape, sorts, narrow, slim]);
  /** Enter opens the one it can only be, however fast it was pressed. */
  const enter = async (typed: string) => {
    const { rows: found } = await thingListFn({ data: { ...params, entity, q: typed } });
    const ends = found.filter(({ id }) => id === typed || id.endsWith(typed.split(/\s+/).at(-1)!));
    const only = found.length === 1 ? found[0] : ends.length === 1 ? ends[0] : undefined;
    // One too old for Vigie may still be known to the app.
    if (only || (!found.length && known?.load)) openOne(only?.id ?? typed);
  };
  return (
    <>
      <PageName up={null}>{called}</PageName>
      <Block
        list kind="file" title={called} ruled
        tag={listed.data && listed.data.of > 0 && <><span className={css.quiet}>{say.count(listed.data.of)}</span>{listed.data.failing > 0 && <Tag tone="bad">{`${say.count(listed.data.failing)} failed`}</Tag>}</>}
        actions={<Find inBlock what={`Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`} q={q} clears={["page"]} onEnter={(text) => void enter(text)} />}
        footer={answer ? rows && rows.length > 0 && (wanted ? <span className={css.quiet}>{say.count(rows.length)} {rows.every(({ id }) => ofThese.has(id)) ? "found" : `in the latest ${say.count(lately.data?.rows.length ?? 0)}`}</span> : <Pages from={answer.from} shown={answer.rows.length} of={total} onGo={(by) => onPage(page + by)} />) : plan.foot && <PagesToCome />}
      >
        <Table
          bars
          of={wanted ? found : listed}
          label={title}
          columns={columns}
          rows={rows?.length || !wanted || settled ? rows : undefined}
          before={before && { rows: before.data.rows.map((one): Row => ({ ...one, name: one.id, waiting: false })), says: before.says }}
          rowId={({ id }) => id}
          onOpen={openOne}
          defaultSort={{ column: "last", desc: true }}
          empty={wanted ? <Unmatched text={wanted} onClear={onClear} /> : <Nothing one={one} part="thing" entity={entity} kind="file" code={sentAs && setting(sentAs)} />}
        />
        {isSilent && <Note>Their names do not come from the app</Note>}
      </Block>
    </>
  );
}
