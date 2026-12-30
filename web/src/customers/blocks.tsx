import { useMemo, useState } from "react";
import type { CustomerFile, Did } from "@server/api/customer.ts";
import { customerStoryFn } from "@web/fns/customers.ts";
import { useScoped } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { Block, Button, ButtonLink, type Columns, columnsOf, Hole, Ident, type Kind, Measure, Name, Named, Pairs, Read, State, StepArea, Table, Tabs } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./customers.module.css";
import { agoOf, customerOf, worthOf } from "./words.ts";

const KIND: Record<Did["kind"], Kind> = { person: "person", service: "service", queue: "queue", mail: "mail" };
const did = columnsOf<Did>();
const endOf = ({ end, bad }: Did) => end && <State tone={bad ? "bad" : end === "Worked" ? "good" : "quiet"}>{end}</State>;
/** What it was for, or what it was refused with, is beside it: it takes the room its name leaves. On a phone it is under it, after how it ended and the time. */
const didFor = (narrow: boolean): Columns<Did> => [
  ...(narrow ? [] : [did.accessor("at", { header: "When", enableSorting: false, cell: ({ row: { original } }) => <Read>{say.precise(original.at)}</Read>, meta: { width: "132px", waits: "word" } })]),
  did.accessor("says", { header: "What", enableSorting: false, cell: ({ row: { original: one } }) => { const what = <Named kind={KIND[one.kind]} bad={one.bad}>{one.kind === "mail" && !one.says.includes(" ") ? <Ident>{one.says}</Ident> : one.says}</Named>; return narrow || !one.note ? what : <span className={css.pair}>{what}<span><Read>{one.note}</Read></span></span>; }, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  ...(narrow ? [did.accessor("note", { header: "Said", enableSorting: false, cell: ({ row: { original: one } }) => <span className={css.pair}>{endOf(one)}<span>{[say.precise(one.at), one.note].filter(Boolean).join(", ")}</span></span>, meta: { phone: "under", waits: "word" } })] : [
    did.accessor("end", { header: "Ended", enableSorting: false, cell: ({ row: { original } }) => endOf(original), meta: { width: "92px" } }),
    did.accessor("took", { header: "Took", enableSorting: false, cell: ({ row: { original: { kind, took } } }) => (took === null ? (kind === "queue" || kind === "mail" ? say.took(took) : "") : kind === "person" ? say.length(Math.max(60_000, took)) : say.length(took)), meta: { width: "88px", align: "end" } }),
  ]),
];
const PAGE = 200;
/** On a phone the blocks after it are under it: they are never two hundred rows away. */
const FIRST = 20;

/** All they did, and all that was done for them. `wrong`: something of it is trouble. */
export function StoryBlock({ of, id, wrong, only, most = PAGE, onOnly, onMore }: { of: "accounts" | "people"; id: string; wrong: boolean; only: boolean; most?: number; onOnly: (only: boolean) => void; onMore: (most: number) => void }) {
  const [go, narrow] = [useGo(), useNarrow()];
  const story = useScoped(customerStoryFn, { of, id, ...(only && { only: "trouble" as const }), most });
  const [turns, setTurns] = useState(1);
  const all = story.data?.rows;
  const rows = narrow ? all?.slice(0, turns * FIRST) : all;
  const isLast = rows?.length === all?.length;
  const columns = useMemo(() => didFor(narrow), [narrow]);
  const open = (row: string) => { const to = rows?.find((one) => one.id === row)?.to; if (to) go(to); };
  return (
    <Block kind="logs" title="Story" tabs={wrong ? <Tabs label="What is listed" value={only ? "trouble" : "all"} onChange={(next) => onOnly(next === "trouble")} tabs={[{ value: "all", label: "Story" }, { value: "trouble", label: "Trouble" }]} /> : undefined} footer={(!isLast || story.data?.more) && <Button onClick={() => { setTurns(turns + 1); if (isLast) onMore(most + PAGE); }}>Show more</Button>}>
      <Table label={only ? "Their trouble" : "Their story"} of={story} fit columns={columns} rows={rows} rowId={(row) => row.id} onOpen={open} empty={only ? "Nothing went wrong in this period" : "Nothing in this period"} />
    </Block>
  );
}

type Person = CustomerFile["people"][number];
const person = columnsOf<Person>();
const PEOPLE: Columns<Person> = [person.accessor("name", { header: "Person", meta: { width: "minmax(0, 1fr)" } }), person.accessor("seen", { header: "Seen", cell: (cell) => agoOf(cell.getValue()), meta: { width: "110px", align: "end" } })];
type Alike = CustomerFile["same"][number];
const alike = columnsOf<Alike>();
const sameAt = (now: number): Columns<Alike> => [
  alike.accessor("name", { header: "Customer", enableSorting: false, meta: { width: "minmax(0, 1fr)" } }),
  alike.accessor("at", { header: "Since", enableSorting: false, cell: ({ row: { original: { at, waits } } }) => (waits ? say.since(at, now) : agoOf(at)), meta: { width: "110px", align: "end" } }),
];
/** As many as are shown of those who have the same trouble. */
const FEW = 6;
type Key = CustomerFile["keys"][number];
const key = columnsOf<Key>();
const KEYS: Columns<Key> = [
  key.accessor("key", { header: "Key", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(0, 1fr)" } }),
  key.accessor("calls", { header: "Calls", enableSorting: false, cell: (cell) => say.count(cell.getValue()), meta: { width: "72px", align: "end" } }),
  key.accessor("refused", { header: "Refused", enableSorting: false, cell: (cell) => say.count(cell.getValue()), meta: { width: "84px", align: "end" } }),
  key.accessor("last", { header: "Last", enableSorting: false, cell: (cell) => agoOf(cell.getValue()), meta: { width: "112px", align: "end" } }),
];
type Met = CustomerFile["issues"][number];
const met = columnsOf<Met>();
const MET: Columns<Met> = [met.accessor("title", { header: "Issue", meta: { width: "minmax(0, 1fr)" } }), met.accessor("last", { header: "Last", cell: (cell) => agoOf(cell.getValue()), meta: { width: "110px", phone: "84px", align: "end" } })];

/** Which of the blocks about them there are. */
export type FactsPlan = { account: string[]; people: boolean; keys: boolean; spent: boolean; same: boolean; issues: boolean };
const accountOf = (of: CustomerFile) => {
  const one = of.people.length === 1 ? of.people[0]! : null;
  return [
    ["Id", <Ident key="id">{of.id}</Ident>] as const,
    ...(of.account ? [["Account", <Name key="account" bare of={customerOf({ of: "accounts", ...of.account })} />] as const] : []),
    ...(one ? [["Person", <Name key="person" bare of={customerOf({ of: "people", ...one })} />] as const] : []),
    ...(of.email ? [["E-mail", of.email] as const] : []),
  ];
};
export const factsOf = (of: CustomerFile): FactsPlan => ({ account: accountOf(of).map(([name]) => name), people: of.people.length > 1, keys: of.keys.length > 0, spent: of.worth !== null, same: of.same.length > 0, issues: of.issues.length > 0 });

/** What they are worth, and who else has their trouble: beside it when there is one. */
export function Stakes({ of, plan }: { of?: CustomerFile; plan: FactsPlan }) {
  const open = useOpen();
  const now = useNow();
  const same = useMemo(() => sameAt(now), [now]);
  const months = of?.worth?.months ?? [];
  return (
    <>
      {plan.spent && <Block kind="person" title={of?.worth?.label ?? <Hole w={56} />}><Measure value={of?.worth && worthOf(of.worth.value, of.worth.currency)} label={of?.worth?.note} aside={of?.since && `since ${of.since.slice(0, 4)}`} />{(!of || months.length > 1) && (of ? <StepArea values={months} max={Math.max(...months) * 1.2} /> : <StepArea waiting />)}</Block>}
      {plan.same && <Block kind="alert" title="Same trouble" meta={of && say.count(of.same.length)} actions={of?.troubles[0]?.causeTo && <ButtonLink render={<Go to={of.troubles[0].causeTo.to} />}>{of.troubles[0].causeTo.label}</ButtonLink>}><Table label="Same trouble" fit bare columns={same} rows={of?.same.slice(0, FEW)} rowId={({ id }) => id} onOpen={(id) => open(customerOf(of!.same.find((one) => one.id === id)!))} empty="" /></Block>}
    </>
  );
}

/** Who they are, their keys and what they ran into. */
export function Facts({ of, title, plan }: { of?: CustomerFile; title: string; plan: FactsPlan }) {
  const [go, open] = [useGo(), useOpen()];
  return (
    <>
      <Block kind="file" title={title}>{of ? <Pairs rows={accountOf(of)} /> : <Pairs waiting={plan.account} />}</Block>
      {plan.people && <Block kind="person" title="People" meta={of && say.count(of.people.length)}><Table label="People" fit bare columns={PEOPLE} rows={of?.people} rowId={({ id }) => id} onOpen={(id) => open({ is: "person", id })} empty="" /></Block>}
      {plan.keys && <Block kind="key" title="API keys" meta={of && say.count(of.keys.length)}><Table label="API keys" fit columns={KEYS} rows={of?.keys} rowId={(one) => one.key} onOpen={(id) => go("/logs", { q: `apiKey.id:${id}` })} empty="" /></Block>}
      {plan.issues && <Block kind="issue" title="Issues met" meta={of && say.count(of.issues.length)}><Table label="Issues met" fit bare columns={MET} rows={of?.issues} rowId={({ id }) => id} onOpen={(id) => open({ is: "issue", id })} empty="" /></Block>}
    </>
  );
}
