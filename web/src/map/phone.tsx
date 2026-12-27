import type { Place } from "@server/api/map.ts";
import { useScope } from "@web/lib/scope.ts";
import { Block, columnsOf, Line, Lines, Named, Table, usePlan, type Columns, type Kind } from "../kit/index.ts";
import type { Flow } from "./flow.ts";
import css from "./map.module.css";
import { figureOf, shapeOf } from "./words.ts";

/** How long each trouble was, and which lists there were. */
type Plan = { chains: number[]; lists: [title: string, kind: Kind][] };
const FIRST: Plan = { chains: [4, 2], lists: [["Services", "service"], ["Queues", "queue"], ["Workers", "worker"], ["Postgres", "database"], ["Stores and providers", "provider"], ["Callers", "person"]] };

/** Without room for ribbons: first each trouble with what leads to it and what is behind it, then the five columns as lists. */
export function Lists({ flow, onPick }: { flow?: Flow; onPick: (id: string) => void }) {
  const [chains, lists] = [flow && chainsOf(flow), flow && listsOf(flow)];
  const plan = usePlan<Plan>(`map lists ${useScope().env}`, chains && lists && { chains: chains.map(({ length }) => length), lists: lists.map(({ title, kind }) => [title, kind]) }, FIRST);
  const all = lists ?? plan.lists.map(([title, kind]) => ({ title, kind, rows: undefined }));
  return (
    <>
      {(chains ?? plan.chains).length > 0 && (
        <Block tone="bad" title="In trouble" meta={chains && chains.length > 1 ? chains.length : undefined}>
          {chains ? chains.map((chain, nth) => (
            <div key={chain.map(({ id }) => id).join()} className={css.chain}>
              <Lines label={chain.map(({ name }) => name).join(", ")}>
                {chain.map((place, i) => <Line key={place.id} nth={nth + i} name={<Named kind={shapeOf(place)} bad={Boolean(place.trouble)}>{place.name}</Named>} figure={figureOf(place, flow!.minutes)} bad={Boolean(place.trouble)} onPress={() => onPick(place.id)} />)}
              </Lines>
            </div>
          )) : plan.chains.map((many, i) => <div key={i} className={css.chain}><Lines label="In trouble" waiting={many} /></div>)}
        </Block>
      )}
      {all.map(({ title, kind, rows }) => (
        <Block key={title} kind={kind} title={title} actions={<span>{title === "Queues" ? "waiting" : "a minute"}</span>}>
          <Table label={title} fit bare most={7} columns={COLUMNS} rows={rows?.map((place) => ({ id: place.id, name: place.name, kind: shapeOf(place), bad: Boolean(place.trouble), figure: figureOf(place, flow!.minutes) }))} rowId={({ id }) => id} isBad={({ bad }) => bad} onOpen={onPick} onSelect={onPick} empty="" />
        </Block>
      ))}
    </>
  );
}
type Row = { id: string; name: string; kind: Kind; bad: boolean; figure: string };
const line = columnsOf<Row>();
const COLUMNS: Columns<Row> = [
  line.accessor("name", { header: "Name", cell: ({ row }) => <Named kind={row.original.kind} bad={row.original.bad}>{row.original.name}</Named>, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  line.accessor("figure", { header: "", meta: { width: "110px", align: "end" } }),
];

type List = { title: string; kind: Kind; rows: Place[] };
function listsOf(flow: Flow): List[] {
  const first = (places: readonly Place[]) => places.toSorted((a, b) => Number(Boolean(b.trouble)) - Number(Boolean(a.trouble)) || flow.rate(b) - flow.rate(a));
  const of = (...kinds: Place["kind"][]) => first(flow.map.places.filter(({ kind }) => kinds.includes(kind)));
  const lists: List[] = [
    { title: flow.service?.name ?? "Services", kind: "service", rows: first(flow.code) },
    { title: "Queues", kind: "queue", rows: of("queue") },
    { title: "Workers", kind: "worker", rows: of("worker") },
    ...of("database").map((store): List => ({ title: store.name, kind: "database", rows: of("table").filter((table) => table.in === store.id) })),
    { title: "Stores and providers", kind: "provider", rows: of("cache", "provider") },
    { title: "Callers", kind: "person", rows: of("caller") },
  ];
  return lists.filter(({ rows }) => rows.length);
}

/** Every trouble once, with the busiest way to it and what is in its way: Orders, receipts.email, worker-1, Postwing. */
export function chainsOf(flow: Flow): Place[][] {
  const { places, links } = flow;
  const busiest = (id: string, side: "from" | "to") => places.get(links.filter((one) => one[side === "from" ? "to" : "from"] === id).toSorted((a, b) => b.failed - a.failed || b.calls - a.calls)[0]?.[side] ?? "");
  const seen = new Set<string>();
  const chains: Place[][] = [];
  const add = (chain: (Place | undefined)[]) => {
    const whole = chain.filter((one): one is Place => one !== undefined);
    if (whole.every(({ id, trouble }) => !trouble || seen.has(id))) return;
    for (const { id } of whole) seen.add(id);
    chains.push(whole);
  };
  const wrong = [...places.values()].filter(({ trouble }) => trouble).toSorted((a, b) => a.trouble!.at - b.trouble!.at);
  for (const one of wrong.filter(({ kind }) => kind === "queue")) {
    const by = places.get(one.trouble!.by ?? "");
    const worker = by?.kind === "worker" ? by : busiest(one.id, "to");
    add([busiest(one.id, "from"), one, worker, by?.kind === "provider" ? by : worker ? busiest(worker.id, "to") : undefined]);
  }
  for (const one of wrong) if (!seen.has(one.id)) add(one.kind === "module" || one.kind === "service" ? [one, links.some(({ from, failed }) => from === one.id && failed) ? busiest(one.id, "to") : undefined] : [busiest(one.id, "from"), one]);
  return chains;
}
