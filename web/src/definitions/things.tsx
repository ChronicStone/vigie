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
import { BarTools, PageName } from "@web/shell/bar.tsx";
import { Find } from "@web/shell/find.tsx";
import { Nothing, setting } from "@web/shell/nothing.tsx";
import { Block, type Columns, columnsOf, Hole, Ident, Note, State, Table, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { Thing } from "./named.tsx";
import { spoken } from "./order.ts";

const NONE: { entity: string; id: string }[] = [];
type Row = Seen & { held: boolean; name: string; facts?: ShownFact[]; waiting: boolean };
const row = columnsOf<Row>();
type Fact = Layouts["entities"][string]["facts"][number];
/** A number needs little room and a name needs all it can get. What nothing says the kind of is a word. */
const ROOM: Partial<Record<NonNullable<Fact["kind"]>, string>> = { money: "110px", number: "90px", duration: "90px", flag: "80px", time: "128px" };
const NUMBERS = new Set<Fact["kind"]>(["money", "number", "duration"]);

/** With little room they go: without a word beside them they say little, and they are on its page. */
const BARE = new Set<Fact["kind"]>(["number", "flag", "time"]);
const kindBy = (values: readonly (string | number | boolean)[]): Fact["kind"] => (!values.length ? undefined : values.every((value) => typeof value === "number") ? "number" : values.every((value) => typeof value === "boolean") ? "flag" : values.every((value) => /^\d{4}-\d\d-\d\dT/.test(String(value))) ? "time" : undefined);

/** What the wait keeps of a list: how many letters each fact takes, whether something went wrong with one of them, and whether something is said under it. */
type Plan = { letters: number[]; /** Of what kind each is, by its values when the project does not say. */ kinds: Fact["kind"][]; wrong: boolean; note: boolean };
/** A name is never cut: its column is as wide as the longest of the list, in steps of eight letters, so a new row seldom moves it. */
const roomFor = (letters: number) => Math.min(5, Math.max(1, Math.ceil(letters / 8))) * 8;
const lettersOf = (rows: readonly Row[], i: number, label: string) => roomFor(Math.max(label.length, ...rows.flatMap(({ facts }) => facts?.[i] ?? []).map(({ value }) => (typeof value === "string" ? value.length : 0))));
const trackFor = (letters: number) => `minmax(${letters * 7 + 24}px, ${letters}fr)`;

const saysOf = (fact: ShownFact) => (fact.hidden ? "Hidden" : written(fact.value, fact));
const isWrong = ({ failed, held }: Row) => held || failed > 0;
const wrongOf = ({ failed, held }: Row) => (held ? "Blocked" : failed ? `${say.count(failed)} failed` : "");
/** Without a column over it a bare number, an hour or a yes is of nothing. */
const speaks = ({ value, kind, unit, hidden }: ShownFact) => !hidden && value !== null && value !== "" && kind !== "flag" && kind !== "time" && typeof value !== "boolean" && (kind === "money" || kind === "duration" || unit !== undefined || typeof value !== "number") && !/^\d{4}-\d\d-\d\dT/.test(String(value));
/** One line for a phone: "Blocked, €412.60, Packed". */
const lineOf = (one: Row) => [wrongOf(one), ...(one.facts?.filter(speaks).map(saysOf) ?? [say.times(one.events, "event")])].filter(Boolean).join(", ");

/** What the code says to know of one at a glance, then what Vigie knows: what went wrong, and when it was last spoken of. */
function columnsFor(facts: readonly Fact[], { letters, kinds, wrong }: Plan, narrow: boolean, slim: boolean): Columns<Row> {
  const name = row.accessor("name", { header: "Name", cell: ({ row: { original: one } }) => { const called = one.name === one.id ? <Ident>{one.name}</Ident> : one.name; return narrow && isWrong(one) ? <State tone="bad">{called}</State> : called; }, meta: { width: `minmax(${slim ? 112 : 140}px, 16fr)`, waits: "name" } });
  const last = row.accessor("last", { header: "Last", cell: (cell) => say.ago(cell.getValue()), meta: { width: slim ? "108px" : "120px", align: "end", phone: "108px" } });
  if (narrow) return [name, row.accessor(lineOf, { id: "line", header: "Line", cell: ({ row: { original: one } }) => (one.waiting ? <Hole w={140} /> : lineOf(one)), meta: { width: "1fr", phone: "under", waits: "name" } }), last];
  return [
    name,
    // With little room the bare numbers and the hours go: they are on its page.
    ...facts.map(({ label, kind }, i) => ({ label, kind: kind ?? kinds[i], i })).filter(({ kind }) => !(slim && BARE.has(kind))).map(({ label, kind, i }) => row.accessor(({ facts: said }) => said?.[i]?.value ?? "", { id: `fact ${label}`, header: label, cell: ({ row: { original: { facts: said, waiting }, index } }) => {
      const fact = said?.[i];
      if (!fact) return waiting ? <Hole w={`${40 + ((index * 23 + i * 31) % 37)}%`} /> : "–";
      return fact.thing && !fact.hidden ? <Thing {...fact.thing} /> : saysOf(fact);
    }, meta: { width: (kind && ROOM[kind]) ?? trackFor(letters[i] ?? 16), ...(kind && NUMBERS.has(kind) && { align: "end" as const }) } })),
    // Only when something did: a column where nothing is written takes the room of a name.
    ...(wrong ? [row.accessor((one) => (one.held ? Number.MAX_SAFE_INTEGER : one.failed), { id: "failed", header: "Went wrong", cell: ({ row: { original: one } }) => isWrong(one) && <State tone="bad">{wrongOf(one)}</State>, meta: { width: slim ? "98px" : "112px" } })] : []),
    ...(facts.length ? [] : [row.accessor("events", { header: "Events", cell: (cell) => say.count(cell.getValue()), meta: { width: "90px", align: "end" } })]),
    last,
  ];
}

/** Every one of these that the app spoke of in the period, or the ones that are looked for, whenever that was. */
export function ThingList({ entity, q = "", onClear }: { entity: string; q?: string; onClear: () => void }) {
  const { layouts } = useLayouts();
  const open = useOpen();
  const [narrow, slim] = [useNarrow(), useSlim()];
  const { params } = useScope();
  const wanted = useDeferredValue(q.trim());
  const lately = useScoped(thingListFn, { entity });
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
  const rows = all?.map((one): Row => ({ ...one, name: one.id, waiting: briefs.waitsFor({ entity, id: one.id }), ...briefs.of({ entity, id: one.id }) })).filter(({ id, name }) => !words || ofThese.has(id) || `${id} ${name}`.toLowerCase().includes(words));
  // When it does not, a column of dashes says nothing.
  const isSilent = Boolean(known?.load) && rows !== undefined && rows.length > 0 && rows.every(({ facts, waiting }) => !facts && !waiting);
  const facts = known?.load && !isSilent ? known.facts : undefined;
  const newest = (wanted ? found : lately).data?.rows;
  const said = [newest?.[0] && newest[0].of > newest.length && `The latest ${say.count(newest.length)} of ${say.count(newest[0].of)}`, isSilent && "Their names do not come from the app"].filter(Boolean).join(". ");
  const plan = usePlan<Plan>(`list of ${entity}`, rows?.length && !rows.some(({ waiting }) => waiting) ? { letters: (facts ?? []).map(({ label }, i) => lettersOf(rows, i, label)), kinds: (facts ?? []).map(({ kind }, i) => kind ?? kindBy(rows.flatMap(({ facts }) => facts?.[i]?.value ?? []))), wrong: rows.some(isWrong), note: said !== "" } : undefined, { letters: [], kinds: [], wrong: false, note: false });
  const shape = JSON.stringify({ ...plan, wrong: rows ? rows.some(isWrong) : plan.wrong });
  const columns = useMemo(() => columnsFor(facts ?? [], JSON.parse(shape) as Plan, narrow, slim), [facts, shape, narrow, slim]);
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
      <PageName up={null}>{title}</PageName>
      <BarTools><Find what={`Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`} q={q} onEnter={(text) => void enter(text)} /></BarTools>
      <Block list title={title}>
        <Table
          of={wanted ? found : lately}
          label={title}
          columns={columns}
          rows={rows?.length || !wanted || settled ? rows : undefined}
          rowId={({ id }) => id}
          onOpen={openOne}
          defaultSort={{ column: "last", desc: true }}
          empty={wanted ? <Unmatched text={wanted} onClear={onClear} /> : <Nothing one={one} part="thing" entity={entity} kind="file" code={sentAs && setting(sentAs)} />}
        />
        {rows ? rows.length > 0 && said && <Note>{said}</Note> : plan.note && <Note />}
      </Block>
    </>
  );
}
