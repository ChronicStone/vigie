import { type ReactNode, useDeferredValue, useMemo } from "react";
import type { Seen } from "@server/definitions/one.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import { thingListFn } from "@web/fns/definitions.ts";
import { useScoped } from "@web/lib/api.ts";
import { type Layouts, useBriefs, useLayouts } from "@web/lib/definitions.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { written } from "@web/lib/write.ts";
import { useBefore } from "@web/shell/before.ts";
import { PageName } from "@web/shell/bar.tsx";
import { Find } from "@web/shell/find.tsx";
import { OrGone } from "@web/shell/gone.tsx";
import { Nothing, setting } from "@web/shell/nothing.tsx";
import { Block, Chip, type Columns, columnsOf, Hole, Ident, Note, Pages, PagesToCome, State, Table, Tag, TwoLines, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { Thing } from "./named.tsx";
import { isWho, shortOf, spoken } from "./order.ts";
import { kindBy } from "../../../server/lib/kind-by.ts";
import css from "./definitions.module.css";

const NONE: { entity: string; id: string }[] = [];
type Row = Omit<Seen, "broke" | "failing"> & { held: boolean; /** The step it did not pass. */ at: string | null; name: string; facts?: ShownFact[]; waiting: boolean };
const row = columnsOf<Row>();
type Fact = Layouts["entities"][string]["facts"][number];
/** A number needs little room and a name needs all it can get. What nothing says the kind of is a word. */
const ROOM: Partial<Record<NonNullable<Fact["kind"]>, string>> = { money: "120px", number: "110px", duration: "110px", flag: "90px" };
const WORD = "130px";
/** Beside each other on a tablet. */
const SLIM = { name: "104px", word: "100px", money: "108px", failed: "112px" };
const NUMBERS = new Set<Fact["kind"]>(["number", "duration"]);

/** With little room they go: without a word beside them they say little, and they are on its page. */
const BARE = new Set<Fact["kind"]>(["number", "flag"]);
/** Who it is for, then the other words, what is paid, what is counted, and yes or no: each in the order the project says them. An hour is on its page: the list says when it was last there. */
const rankOf = ({ label, kind }: Fact) => (isWho(label) ? 0 : kind === "flag" ? 4 : kind === "money" ? 2 : NUMBERS.has(kind) ? 3 : 1);

/** What the wait keeps of a list: its name, its columns with the kind of each, by its values when the project does not say, whether something is said under it, and how many pages it has. */
type Plan = { title: string; facts: Fact[]; foot: boolean; /** It has more than one page. */ paged?: boolean };

const saysOf = (fact: ShownFact) => (fact.hidden ? "Hidden" : written(fact.value, fact));
const isWrong = ({ failed, held }: Row) => held || failed > 0;
const wrongOf = ({ failed, held, at }: Row) => at ?? (held ? "Blocked" : failed ? `${say.count(failed)} failed` : "");
/** Without a column over it a bare number, an hour or a yes is of nothing. */
const speaks = ({ value, kind, unit, hidden }: ShownFact) => !hidden && value !== null && value !== "" && kind !== "flag" && kind !== "time" && typeof value !== "boolean" && (kind === "money" || kind === "duration" || unit !== undefined || typeof value !== "number") && !/^\d{4}-\d\d-\d\dT/.test(String(value));
/** On a phone, under its name: "Hôtel des Trois Écluses, Packed". Of one that failed, where it did and whose it is. */
const lineOf = (one: Row, order: readonly number[]) => (one.facts && order.flatMap((i) => one.facts?.[i] ?? []).filter((fact) => fact.kind !== "money" && speaks(fact)).slice(0, isWrong(one) ? 1 : 2).map(saysOf).join(", ")) ?? say.times(one.events, "event");
const amountOf = ({ facts }: Row) => { const paid = facts?.find((fact) => fact.kind === "money" && speaks(fact)); return paid && saysOf(paid); };
function OnPhone({ of, called, order }: { of: Row; called: ReactNode; order: readonly number[] }) {
  const line = of.waiting ? <Hole w={140} /> : <span className={css.line}>{lineOf(of, order)}</span>;
  return <TwoLines name={called} figure={amountOf(of)} under={isWrong(of) ? <span className={css.under}><State tone="bad">{wrongOf(of)}</State>{line}</span> : line} aside={say.ago(of.last).replace(" ago", "")} />;
}

/** What the code says to know of one at a glance, then what Vigie knows: where it stopped, and when it was last spoken of. `sorts`: all of them are here. Of one page among several the order would be of that page alone. */
export function columnsFor(one: string, facts: readonly Fact[], sorts: boolean, narrow: boolean, slim: boolean): Columns<Row> {
  const enableSorting = sorts;
  const shown = facts
    .map((fact, i) => ({ ...fact, i }))
    .filter(({ kind }) => kind !== "time" && !(slim && BARE.has(kind)))
    .toSorted((a, b) => rankOf(a) - rankOf(b) || a.i - b.i);
  const calledOf = (one_: Row) => (one_.name === one_.id ? <Ident>{one_.name}</Ident> : <b className={css.name}>{shortOf(one_.name, one)}</b>);
  const order = shown.map(({ i }) => i);
  // One column, and still the one it is sorted by.
  if (narrow) return [row.accessor("last", { header: one, enableSorting: false, cell: ({ row: { original } }) => <OnPhone of={original} called={calledOf(original)} order={order} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];
  const paid = shown.findIndex(({ kind }) => kind === "money");
  const roomOf = ({ kind }: Fact) => (slim && (kind === "money" ? SLIM.money : !kind || !ROOM[kind] ? SLIM.word : undefined)) || (kind && ROOM[kind]) || WORD;
  const isWord = ({ label, kind }: Fact) => rankOf({ label, kind }) < 2;
  const name = row.accessor("name", { header: one, enableSorting, cell: ({ row: { original } }) => calledOf(original), meta: { width: shown.some(isWord) ? (slim ? SLIM.name : WORD) : "minmax(140px, 1fr)", waits: "name" } });
  const last = row.accessor("last", { header: "Last", enableSorting, cell: (cell) => <span className={css.quiet}>{say.ago(cell.getValue()).replace(" ago", "")}</span>, meta: { width: "100px", align: "end" } });
  return [
    name,
    ...shown.map(({ label, kind, i }, nth) => row.accessor(({ facts: said }) => said?.[i]?.value ?? "", { id: `fact ${label}`, header: label, enableSorting, cell: ({ row: { original: { facts: said, waiting }, index } }) => {
      const fact = said?.[i];
      if (!fact) return waiting ? <Hole w={`${40 + ((index * 23 + i * 31) % 37)}%`} /> : "–";
      return <span className={nth === 0 ? css.lit : kind === "money" ? css.name : css.quiet}>{fact.thing && !fact.hidden ? <Thing {...fact.thing} /> : saysOf(fact)}</span>;
    }, // Where there is no room the others leave one by one: who it is for and what is paid stay, as on a phone.
    meta: { ...(nth === 0 && isWord({ label, kind }) ? { width: "minmax(168px, 1fr)", phone: "minmax(90px, 1fr)" } : { width: roomOf({ label, kind }), ...(nth > 0 && nth !== paid && { phone: false as const }) }), ...((kind === "money" || NUMBERS.has(kind)) && { align: "end" as const }) } })),
    ...(facts.length ? [] : [row.accessor("events", { header: "Events", enableSorting, cell: (cell) => <span className={css.quiet}>{say.count(cell.getValue())}</span>, meta: { width: "110px", align: "end" } })]),
    row.accessor(wrongOf, { id: "failed", header: "Failed at", enableSorting, cell: ({ row: { original } }) => isWrong(original) && <State tone="bad">{wrongOf(original)}</State>, meta: { width: slim ? SLIM.failed : "160px" } }),
    last,
  ];
}

/** Every one of these that the app spoke of in the period, or the ones that are looked for, whenever that was. */
export function ThingList({ entity, q = "", page = 1, failed = false, onPage, onClear }: { entity: string; q?: string; page?: number; /** Only the ones that failed. */ failed?: boolean; onPage: (page: number) => void; onClear: (what: "q" | "only") => void }) {
  const { layouts, known: isTold } = useLayouts();
  const open = useOpen();
  const [narrow, slim] = [useNarrow(), useSlim()];
  const { params } = useScope();
  const wanted = useDeferredValue(q.trim());
  const only = failed ? { failed } : {};
  const listed = useScoped(thingListFn, { entity, page: page - 1, ...only });
  // The app says their names, so those are looked for here, in more of them than one page has.
  const latest = useScoped(thingListFn, { entity, ...only }, { enabled: wanted !== "" });
  const lately = latest.data && wanted ? latest : listed;
  const found = useScoped(thingListFn, { entity, q: wanted, ...only }, { enabled: wanted !== "" });
  const settled = found.isSuccess && !found.isPlaceholderData && wanted === q.trim();
  const known = layouts.entities[entity];
  const title = known?.title ?? spoken(entity);
  const one = spoken(entity).toLowerCase();
  const openOne = (id: string) => open({ is: "entity", of: entity, id });
  const sentAs = known?.ids.find((id) => typeof id === "string" && /^\w+\.\w+$/.test(id)) as string | undefined;
  const words = wanted.toLowerCase();
  const all = useMemo(() => (words && settled ? [...new Map([...found.data.rows, ...(lately.data?.rows ?? [])].map((one) => [one.id, one])).values()] : lately.data?.rows), [words, settled, found.data, lately.data]);
  const ofThese = useMemo(() => new Set(settled ? found.data.rows.map(({ id }) => id) : []), [settled, found.data]);
  const before = useBefore(thingListFn, { entity, page: 0 }, { part: "thing", entity, isEmpty: !wanted && !failed && listed.data?.rows.length === 0 });
  const briefs = useBriefs((all?.length ? all : before?.data.rows)?.map(({ id }) => ({ entity, id })) ?? NONE, Boolean(known?.load && known.facts.length));
  // The list does not wait for the app: names take the place of ids when it answers.
  const asRow = (one: Omit<Row, "name" | "facts" | "waiting">): Row => ({ ...one, name: one.id, waiting: briefs.waitsFor({ entity, id: one.id }), ...briefs.of({ entity, id: one.id }) });
  const every = all?.map(asRow);
  const earlier = before?.data.rows.map(asRow);
  const named = every?.length ? every : earlier;
  const rows = words ? every?.filter((one) => ofThese.has(one.id) || `${one.id} ${one.name} ${(one.facts ?? []).filter(({ hidden }) => !hidden).map(saysOf).join(" ")}`.toLowerCase().includes(words)) : every;
  // When it does not, a column of dashes says nothing.
  const isSilent = Boolean(known?.load) && named !== undefined && named.length > 0 && named.every(({ facts, waiting }) => !facts && !waiting);
  const facts = known?.load && !isSilent ? known.facts : undefined;
  const answer = (wanted ? found : listed).data;
  const total = answer?.of ?? 0;
  const isPaged = answer && answer.rows.length < total;
  const plan = usePlan<Plan>(`list of ${entity}`, named?.length && (!known?.load || named.some(({ facts, waiting }) => facts || !waiting)) ? { title, facts: (facts ?? []).map(({ label, kind }, i) => ({ label, kind: kind ?? kindBy(named.flatMap(({ facts }) => facts?.[i]?.value ?? [])) })), foot: total > 0, paged: isPaged } : undefined, { title, facts: [], foot: false });
  const called = known?.title ?? plan.title;
  // Until the project has said its columns they are those of the last time, and so are the kinds it leaves out.
  const shape = JSON.stringify(isTold ? (facts ?? []).map((fact) => ({ ...fact, kind: fact.kind ?? listed.data?.kinds[fact.label] ?? plan.facts.find(({ label }) => label === fact.label)?.kind })) : plan.facts);
  const sorts = !(isPaged ?? plan.paged);
  const columns = useMemo(() => columnsFor(spoken(entity), JSON.parse(shape) as Fact[], sorts, narrow, slim), [entity, shape, sorts, narrow, slim]);
  /** Enter opens the one it can only be, however fast it was pressed. */
  const enter = async (typed: string) => {
    const { rows: found } = await thingListFn({ data: { ...params, entity, q: typed } });
    const ends = found.filter(({ id }) => id === typed || id.endsWith(typed.split(/\s+/).at(-1)!));
    const only = found.length === 1 ? found[0] : ends.length === 1 ? ends[0] : undefined;
    // One too old for Vigie may still be known to the app.
    if (only || (!found.length && known?.load)) openOne(only?.id ?? typed);
  };
  return (
    <OrGone error={listed.error} name={called} up={null} to="/" all="Home">
      <PageName up={null}>{called}</PageName>
      <Block
        list kind="file" title={called} ruled
        tag={listed.data && listed.data.of > 0 && <><span className={css.quiet}>{say.count(listed.data.of)}</span>{!failed && listed.data.failing > 0 && <Tag tone="bad" link={<Go to="." search={{ only: "failed" }} />}>{`${say.count(listed.data.failing)} failed`}</Tag>}</>}
        actions={<>{failed && <Chip onRemove={() => onClear("only")}>Failed</Chip>}<Find inBlock what={`Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`} q={q} clears={["page"]} onEnter={(text) => void enter(text)} /></>}
        footer={answer ? rows && rows.length > 0 && (wanted ? <span className={css.quiet}>{say.count(rows.length)} {rows.every(({ id }) => ofThese.has(id)) ? "found" : `in the latest ${say.count(lately.data?.rows.length ?? 0)}`}</span> : <Pages from={answer.from} shown={answer.rows.length} of={total} onGo={(by) => onPage(page + by)} />) : plan.foot && <PagesToCome />}
      >
        <Table
          bars={!narrow}
          pair={narrow}
          of={wanted ? found : listed}
          label={title}
          columns={columns}
          rows={rows?.length || !wanted || settled ? rows : undefined}
          before={before && earlier && { rows: earlier, says: before.says }}
          rowId={({ id }) => id}
          onOpen={openOne}
          defaultSort={{ column: "last", desc: true }}
          empty={wanted ? <Unmatched text={wanted} onClear={() => onClear("q")} /> : failed ? <Unmatched onClear={() => onClear("only")} /> : <Nothing one={one} part="thing" entity={entity} kind="file" code={sentAs && setting(sentAs)} />}
        />
        {isSilent && <Note>Their names do not come from the app</Note>}
      </Block>
    </OrGone>
  );
}
