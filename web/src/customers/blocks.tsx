import { useMemo } from "react";
import type { CustomerFile, Did } from "@server/api/customer.ts";
import { customerStoryFn } from "@web/fns/customers.ts";
import { useScoped } from "@web/lib/api.ts";
import { useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { Block, Button, type Columns, columnsOf, Feed, FeedItem, Ident, type Kind, Meter, Name, Named, Pairs, Read, Segmented, State, Table } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./customers.module.css";
import { type Lane, Lanes, type LaneToCome } from "./day.tsx";
import { agoOf, customerOf, timesOf } from "./words.ts";

/** When they were there, what they asked, and what is on its way to them. */
export function lanesOf({ lanes: { visits, requests, jobs, ways }, now }: CustomerFile): Lane[] {
  const lanes: (Lane | false)[] = [
    visits.length > 0 && { name: "On the site", kind: "person", visits },
    requests.length > 0 && { name: "Requests", kind: "service", points: requests },
    jobs.length > 0 && { name: "Jobs", kind: "run", points: jobs },
    ...ways.map((way): Lane => ({ name: way.name, kind: "queue", to: way.to, bad: way.bad, parts: way.parts, says: way.step ? `${way.step}, ${say.since(way.since, now)}` : `Done ${say.at(way.ended)}` })),
  ];
  return lanes.filter((lane) => lane !== false);
}
/** From their first sign in the period. */
export function DayBlock({ of, waiting }: { of?: CustomerFile; waiting: readonly LaneToCome[] }) {
  if (!of) return waiting.length > 0 && <Block kind="clock" title="Timeline"><Lanes waiting={waiting} /></Block>;
  const lanes = lanesOf(of);
  if (!lanes.length) return null;
  const { visits, requests, jobs, ways } = of.lanes;
  const first = Math.min(...visits.map(([from]) => from), ...requests.map(({ at }) => at), ...jobs.map(({ at }) => at), ...ways.map(({ began }) => began));
  return <Block kind="clock" title="Timeline"><Lanes lanes={lanes} step={of.step} period={[Math.max(of.start, first - (of.now - first) * 0.03), of.now]} /></Block>;
}

const KIND: Record<Did["kind"], Kind> = { person: "person", service: "service", queue: "queue", mail: "mail" };
/** To the second today, since that is what tells one line from the next. */
const momentOf = ({ at }: Did) => (say.day(at) === say.day(Date.now()) ? say.clock(at, "second") : say.at(at, "full"));
const did = columnsOf<Did>();
/** What it was for, or what it was refused with, is beside it: it takes the room its name leaves. On a phone it is under it, after the time. */
const didFor = (narrow: boolean): Columns<Did> => [
  ...(narrow ? [] : [did.accessor("at", { header: "When", enableSorting: false, cell: ({ row: { original } }) => <Read>{momentOf(original)}</Read>, meta: { width: "132px", waits: "word" } })]),
  did.accessor("says", { header: "What", enableSorting: false, cell: ({ row: { original: one } }) => { const what = <Named kind={KIND[one.kind]} bad={one.bad}>{one.kind === "mail" && !one.says.includes(" ") ? <Ident>{one.says}</Ident> : one.says}</Named>; return narrow || !one.note ? what : <span className={css.pair}>{what}<span><Read>{one.note}</Read></span></span>; }, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  ...(narrow ? [did.accessor("note", { header: "Said", enableSorting: false, cell: ({ row: { original: one } }) => [momentOf(one), one.note].filter(Boolean).join(", "), meta: { phone: "under", waits: "word" } })] : []),
  did.accessor("end", { header: "Ended", enableSorting: false, cell: ({ row: { original: { end, bad } } }) => end && <State tone={bad ? "bad" : end === "Worked" ? "good" : "quiet"}>{end}</State>, meta: { width: "92px", phone: "92px" } }),
  did.accessor("took", { header: "Took", enableSorting: false, cell: ({ row: { original: { kind, took } } }) => (took === null ? "" : kind === "person" ? say.length(Math.max(60_000, took)) : say.length(took)), meta: { width: "88px", align: "end", phone: false } }),
];
const PAGE = 200;

/** All they did, and all that was done for them. `wrong`: something of it is trouble. */
export function StoryBlock({ of, id, wrong, only, most = PAGE, onOnly, onMore }: { of: "accounts" | "people"; id: string; wrong: boolean; only: boolean; most?: number; onOnly: (only: boolean) => void; onMore: (most: number) => void }) {
  const [go, narrow] = [useGo(), useNarrow()];
  const story = useScoped(customerStoryFn, { of, id, ...(only && { only: "trouble" as const }), most });
  const rows = story.data?.rows;
  const columns = useMemo(() => didFor(narrow), [narrow]);
  const open = (row: string) => { const to = rows?.find((one) => one.id === row)?.to; if (to) go(to); };
  return (
    <Block kind="logs" title="Story" actions={wrong && <Segmented label="What is listed" value={only ? "trouble" : "all"} onChange={(next) => onOnly(next === "trouble")} options={[{ value: "all", label: "All" }, { value: "trouble", label: "Trouble" }]} />} footer={story.data?.more && <Button onClick={() => onMore(most + PAGE)}>Show more</Button>}>
      <Table label={only ? "Their trouble" : "Their story"} of={story} fit columns={columns} rows={rows} rowId={(row) => row.id} onOpen={open} empty={only ? "Nothing went wrong in this period" : "Nothing in this period"} />
    </Block>
  );
}

type Person = CustomerFile["people"][number];
const person = columnsOf<Person>();
const PEOPLE: Columns<Person> = [person.accessor("name", { header: "Person", meta: { width: "minmax(0, 1fr)" } }), person.accessor("seen", { header: "Seen", cell: (cell) => agoOf(cell.getValue()), meta: { width: "110px", align: "end" } })];
type Device = CustomerFile["devices"][number];
const device = columnsOf<Device>();
const DEVICES: Columns<Device> = [
  device.accessor("name", { header: "Browser", meta: { width: "minmax(0, 1fr)" } }),
  device.accessor("share", { header: "Share", cell: ({ row: { original: one } }) => <Meter value={one.share} of={1} label={say.share(one.share, "short")} />, meta: { width: "120px", phone: "96px", waits: "bar" } }),
  device.accessor("last", { header: "Last", cell: (cell) => agoOf(cell.getValue()), meta: { width: "110px", align: "end" } }),
];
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
const MET: Columns<Met> = [met.accessor("title", { header: "Issue", meta: { width: "minmax(0, 1fr)" } }), met.accessor("last", { header: "Last", cell: (cell) => agoOf(cell.getValue()), meta: { width: "110px", align: "end" } })];

/** Which of the blocks about them there are. */
export type FactsPlan = { account: string[]; people: boolean; keys: boolean; devices: boolean; issues: boolean };
const accountOf = (of: CustomerFile) => {
  const one = of.people.length === 1 ? of.people[0]! : null;
  return [
    ["Id", <Ident key="id">{of.id}</Ident>] as const,
    ...(of.account ? [["Account", <Name key="account" bare of={customerOf({ of: "accounts", ...of.account })} />] as const] : []),
    ...(one ? [["Person", <Name key="person" bare of={customerOf({ of: "people", ...one })} />] as const] : []),
    ...(of.email ? [["E-mail", of.email] as const] : []),
  ];
};
export const factsOf = (of: CustomerFile): FactsPlan => ({ account: accountOf(of).map(([name]) => name), people: of.people.length > 1, keys: of.keys.length > 0, devices: of.devices.length > 0, issues: of.issues.length > 0 });

/** Who they are, their keys, what they come with and what they ran into. */
export function Facts({ of, title, plan }: { of?: CustomerFile; title: string; plan: FactsPlan }) {
  const [go, open] = [useGo(), useOpen()];
  return (
    <>
      <Block kind="file" title={title}>{of ? <Pairs rows={accountOf(of)} /> : <Pairs waiting={plan.account} />}</Block>
      {plan.people && <Block kind="person" title="People" meta={of && say.count(of.people.length)}><Table label="People" fit bare columns={PEOPLE} rows={of?.people} rowId={({ id }) => id} onOpen={(id) => open({ is: "person", id })} empty="" /></Block>}
      {plan.keys && <Block kind="key" title="API keys" meta={of && say.count(of.keys.length)}><Table label="API keys" fit columns={KEYS} rows={of?.keys} rowId={(one) => one.key} onOpen={(id) => go("/logs", { q: `apiKey.id:${id}` })} empty="" /></Block>}
      {plan.devices && <Block kind="browser" title="Comes with"><Table label="Comes with" fit bare columns={DEVICES} rows={of?.devices} rowId={({ name }) => name} empty="" /></Block>}
      {plan.issues && <Block kind="issue" title="Issues met" meta={of && say.count(of.issues.length)}><Table label="Issues met" fit bare columns={MET} rows={of?.issues} rowId={({ id }) => id} onOpen={(id) => open({ is: "issue", id })} empty="" /></Block>}
    </>
  );
}

const VISITS = 3;
/** The last things that happened to them, for the rail of the list. */
export function latestOf(of: CustomerFile, most = 7) {
  return [
    // The last visits say enough: the others are on their page.
    ...of.lanes.visits.map(([at], i) => ({ id: `visit ${at}`, at, kind: "person" as const, says: i ? "Came back" : "Came", bad: false })).slice(-VISITS),
    ...of.lanes.ways.filter(({ bad, began }) => !bad && began >= of.start).map(({ name, began, to }) => ({ id: to, at: began, kind: "queue" as const, says: name, bad: false })),
    ...of.troubles.filter(({ at }) => at >= of.start).map((one) => ({ id: one.id, at: one.at, kind: one.kind, says: timesOf(one), bad: true })),
  ].toSorted((a, b) => b.at - a.at).slice(0, most);
}
export function LatestBlock({ of, waiting }: { of?: CustomerFile; /** How many are to come. */ waiting: number }) {
  const lines = of ? latestOf(of) : [];
  if (of ? !lines.length : !waiting) return null;
  return <Block kind="clock" title="Latest">{of ? <Feed>{lines.map(({ id, at, kind, says, bad }) => <FeedItem key={id} at={say.at(at)} kind={kind} bad={bad}>{says}</FeedItem>)}</Feed> : <Feed waiting={waiting} />}</Block>;
}
