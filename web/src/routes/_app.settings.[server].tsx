import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { serverPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Card, Chart, ChartGroup, Hole, Ident, Measure, Meter, Opens, Rows, Sheet, Tag, Value, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { count, rate, size } from "../lib/say.ts";
import { Facts, Give, ReadDialog } from "../settings/form.tsx";
import form from "../settings/form.module.css";
import { counted, left, moment, seen, when } from "../settings/words.ts";
import { Go } from "../shell/go.tsx";

export const Route = createFileRoute("/_app/settings/server")({ component: ServerPage });

type Server = Awaited<ReturnType<typeof serverPageFn>>;

/** Asked again by itself: whoever has it open while ClickHouse is away waits for it to be back. */
const AGAIN = 10_000;
function ServerPage() {
  const asked = useFn(serverPageFn, undefined, { refetchInterval: AGAIN });
  return <Answer of={asked} waiting={<Page />}>{(data) => <Page data={data} />}</Answer>;
}

/** As it was last time, so that nothing moves when the answer comes. The first time is a new server, and it has no backup yet. `toFix`: for each, whether something is said beside its name. */
const FIRST = { toFix: [true], isBackedUp: false, isFilling: false, refused: false, isTight: false };
const planOf = ({ store, room, backup, broken, waiting, refused }: Server): typeof FIRST => ({
  isFilling: Boolean(waiting), refused: refused.length > 0, isTight: room.disks.some(({ tight }) => tight),
  toFix: [...(store === "there" ? [] : [false]), ...(backup.late ? [true] : []), ...broken.definitions.map(() => true), ...broken.secrets.map(() => true)],
  isBackedUp: !backup.late,
});
function Page({ data }: { data?: Server }) {
  const { toFix, isBackedUp, isFilling, refused, isTight } = usePlan("server", data && planOf(data), FIRST);
  const room = <Room data={data} isTight={isTight} />;
  return (
    <Sheet>
      {toFix.length > 0 && (data ? <ToFix data={data} /> : <Block kind="alert" title="To fix"><Card size="fact">{toFix.map((isSaid, nth) => <Opens key={nth} name={<Hole w={96} />} side={isSaid ? <Hole w={130} /> : undefined} state={<Hole w={72} />} />)}</Card></Block>)}
      {isTight && room}
      <Events data={data} isFilling={isFilling} />
      {!isTight && room}
      {refused && <Refused rows={data?.refused} />}
      <Running data={data} isWhole={!isBackedUp} />
      {isBackedUp && <Backup data={data} />}
    </Sheet>
  );
}

const PLACES: Record<Server["broken"]["secrets"][number]["kind"], { side: string; to: string }> = {
  "sign-in": { side: "Sign-in", to: "/settings/security" },
  channel: { side: "Channel", to: "/settings/channels" },
  agent: { side: "Agent", to: "/alerts/triggers" },
  github: { side: "GitHub", to: "/settings/github" },
  codes: { side: "Two-factor", to: "/settings/people" },
};
/** What `vigie doctor` finds, each with the way to where it is put right. */
function ToFix({ data }: { data: Server }) {
  const { store, broken, mode, backup } = data;
  const [opened, setOpened] = useState<"store" | "backup" | null>(null);
  return (
    <Block tone="bad" kind="alert" title="To fix">
      <Card size="fact">
        {store !== "there" && <Opens name="ClickHouse" state={store === "away" ? "Does not answer" : "Busy"} tone="bad" onOpen={() => setOpened("store")} />}
        {backup.late && <Opens name="Backup" side={BACKED_UP} state={backup.last === null ? "Never made" : `${counted(Math.floor((Date.now() - backup.last) / 86_400_000), "day")} old`} tone="bad" onOpen={() => setOpened("backup")} />}
        {broken.definitions.map(({ file }) => <Opens key={file} name={file} side="Definition" state="Did not load" tone="bad" render={<Go to="/settings/projects" />} />)}
        {broken.secrets.map(({ kind, name }) => <Opens key={`${kind} ${name}`} name={name} side={PLACES[kind].side} state="Secret unreadable" tone="bad" render={<Go to={PLACES[kind].to} />} />)}
      </Card>
      {opened === "backup" && <BackupDialog data={data} onClose={() => setOpened(null)} />}
      {opened === "store" && (
        <ReadDialog title="ClickHouse" onClose={() => setOpened(null)} actions={<Button kind="primary" onClick={() => setOpened(null)}>Done</Button>}>
          {mode === "local" ? <Give label="Start it again">vigie up</Give> : <><Give label="What it says">docker compose -f deploy/compose.yml logs --tail 50 clickhouse</Give><Give label="Start it again">docker compose -f deploy/compose.yml restart clickhouse</Give></>}
        </ReadDialog>
      )}
    </Block>
  );
}

const EVENTS = { id: "events", label: "Events", tone: 1, fill: true } as const;
const QUIET = 5 * 60_000;
const LAST_DAY: [number, number] = [Date.now() - 86_400_000, Date.now()];
const HIGH = 260;
/** Whether they arrive, and whether they are stored. */
function Events({ data, isFilling }: { data?: Server; isFilling: boolean }) {
  const { waiting, arrived, lastEventAt } = data ?? {};
  // Away, with nothing sent since: there is nothing to say of them.
  if (data && !waiting && !arrived) return null;
  const isQuiet = Boolean(lastEventAt) && Date.now() - lastEventAt! > QUIET;
  const end = arrived ? arrived.start + arrived.values.length * arrived.step : LAST_DAY[1];
  return (
    <Block kind="chart" title="Events">
      {(waiting || (!data && isFilling)) && (
        <Card>
          <Value name={waiting ? `Waiting since ${when(waiting.since)}` : <Hole w={168} />} fill={waiting ? { value: waiting.part, of: 1, bad: true, now: count(waiting.rows), whole: waiting.fullIn == null ? "" : untilFull(Date.now() + waiting.fullIn) } : {}}>{null}</Value>
        </Card>
      )}
      {(!data || arrived) && (
        <>
          <Measure value={arrived && rate(arrived.perMinute)} label="a minute" aside={isQuiet && <span className={form.bad}>{`Last one ${seen(lastEventAt!)}`}</span>} />
          <ChartGroup period={arrived ? [arrived.start, end] : LAST_DAY} now={end}>{arrived ? <Chart title="Events a minute" quiet inset start={arrived.start} step={arrived.step} height={HIGH} series={[{ ...EVENTS, values: arrived.values }]} /> : <Chart waiting title="Events a minute" quiet inset height={HIGH} series={[EVENTS]} />}</ChartGroup>
        </>
      )}
    </Block>
  );
}

type Refusal = Server["refused"][number];
const KINDS: Record<Refusal["kind"], string> = { traces: "Traces", logs: "Logs", metrics: "Metrics", visits: "Visits" };
const WHY: Record<Refusal["why"], string> = { number: "Wrong number", long: "Text too long", type: "Wrong type", days: "Too many days", unreadable: "Unreadable" };
const REFUSED: Column<Refusal>[] = [
  { head: "What", width: "minmax(0, 1fr)", cell: ({ kind }) => <b className={form.strong}>{KINDS[kind]}</b> },
  { head: "Why", width: "minmax(0, 1fr)", slim: "under", cell: ({ why }) => WHY[why] },
  { head: "How many", width: "110px", slim: "88px", align: "end", cell: ({ n }) => count(n) },
  { head: "Last one", width: "110px", slim: "88px", align: "end", cell: ({ last }) => when(last) },
];
/** What ClickHouse will never take. The events themselves are in that file, on the server. */
function Refused({ rows }: { rows: Refusal[] | undefined }) {
  return <Block kind="issue" title="Refused" meta="refused.ndjson"><Rows label="Refused by ClickHouse" columns={REFUSED} rows={rows} rowId={({ kind, why }) => `${kind} ${why}`} /></Block>;
}

type Size = { used: number; of: number };
type Place = { name: string; size: Size; /** Too little is left. */ tight: boolean; to?: string };
const DISKS = { both: "Disk", store: "Disk of ClickHouse", vigie: "Disk of Vigie" };
const MEMORY = 0.95;
const memory = (name: string, one: Size): Place => ({ name, size: one, tight: one.used >= one.of * MEMORY });
const placesOf = ({ room, mayStore }: Server): Place[] => [
  ...room.disks.map(({ of, ...disk }) => ({ name: DISKS[of], ...disk, to: mayStore && of !== "vigie" ? "/settings/storage" : undefined })),
  ...(room.store ? [memory("Memory of ClickHouse", room.store)] : []),
  memory("Memory of Vigie", room.vigie),
];
const untilFull = (at: number) => (at <= Date.now() ? "Full" : `Full in ${left(at)}`);
const ROOM: Column<Place>[] = [
  { head: "What", width: "250px", mid: "minmax(0, 1fr)", cell: ({ name }) => <b className={form.strong}>{name}</b> },
  { head: "Used", width: "minmax(0, 1fr)", slim: "under", waits: <Hole as="bar" w="100%" />, cell: (one) => <Meter value={one.size.used} of={one.size.of} bad={one.tight} label={`${one.name}, used`} /> },
  { head: "Now", width: "214px", mid: "160px", align: "end", cell: (one) => <span className={form.quiet}><span className={one.tight ? form.bad : form.lit}>{size(one.size.used)}</span>{` of ${size(one.size.of)}`}</span> },
];
/** A disk that ends is what is wrong: the page opens on it, with the way out. */
function Room({ data, isTight }: { data?: Server; isTight: boolean }) {
  const [opened, setOpened] = useState(false);
  const { disks, folder } = data?.room ?? {};
  const disk = disks?.find(({ tight }) => tight);
  const close = () => setOpened(false);
  const out = disk && (disk.of === "vigie" ? <Button onClick={() => setOpened(true)}>What fills it</Button> : data?.mayStore && <ButtonLink render={<Go to="/settings/storage" />}>Open Storage</ButtonLink>);
  return (
    <Block tone={isTight ? "bad" : undefined} kind="database" title="Room" tag={disk && <Tag tone="bad">{disk.fullAt ? untilFull(disk.fullAt) : `${Math.floor((disk.size.used / disk.size.of) * 100)}% full`}</Tag>} actions={out}>
      <Rows bare size="fact" first={4} label="Room left" columns={ROOM} rows={data && placesOf(data)} rowId={({ name }) => name} open={({ to }) => (to ? <Go to={to} /> : undefined)} />
      {opened && data && (
        <ReadDialog title={DISKS.vigie} onClose={close} actions={<Button kind="primary" onClick={close}>Done</Button>}>
          <Give label="What fills it">{`${data.mode === "local" ? "" : "docker compose -f deploy/compose.yml exec vigie "}du -h -d 1 ${folder}`}</Give>
        </ReadDialog>
      )}
    </Block>
  );
}

type Program = { name: string; version: string; since: number };
const RUNNING: Column<Program>[] = [
  { head: "What", width: "250px", mid: "minmax(0, 1fr)", cell: ({ name }) => <b className={form.strong}>{name}</b> },
  { head: "Version", width: "minmax(0, 1fr)", cell: ({ version }) => <Ident as="text">{version}</Ident> },
  { head: "Started", width: "140px", slim: "104px", align: "end", cell: ({ since }) => <span className={form.quiet}>{`Since ${when(since)}`}</span> },
];
function Running({ data, isWhole }: { data?: Server; isWhole: boolean }) {
  const rows = data && [{ name: "Vigie", ...data.runs.vigie }, ...(data.runs.store ? [{ name: "ClickHouse", ...data.runs.store }] : [])];
  return <Block span={isWhole ? 12 : 8} kind="run" title="Running"><Rows bare size="fact" first={2} label="What runs" columns={RUNNING} rows={rows} rowId={({ name }) => name} /></Block>;
}

const BACKED_UP = "Accounts, alerts, settings";
const COMMAND = { local: "vigie backup", server: "docker compose -f deploy/compose.yml exec vigie vigie backup" };
function Backup({ data }: { data?: Server }) {
  const [opened, setOpened] = useState(false);
  return (
    <Block span={4} kind="lock" title="Backup">
      <Card size="fact">
        <Opens name={BACKED_UP} onOpen={() => data && setOpened(true)} />
        <Value name={<span className={form.quiet}>Last one</span>}>{data ? <span className={form.lit}>{data.backup.last === null ? "None yet" : seen(data.backup.last)}</span> : <Hole w={56} />}</Value>
      </Card>
      {opened && data && <BackupDialog data={data} onClose={() => setOpened(false)} />}
    </Block>
  );
}
function BackupDialog({ data: { backup: { last, folder }, mode }, onClose }: { data: Server; onClose: () => void }) {
  return (
    <ReadDialog title="Backup" onClose={onClose} actions={<><ButtonLink render={<a href="https://vigie.chronicstone.dev/docs/self-host/backups" target="_blank" rel="noreferrer" />}>Each day</ButtonLink><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <Facts rows={[["Last one", last === null ? "None yet" : moment(last)], ["Kept in", <span key="folder" className={form.mono}>{folder}</span>]]} />
      <Give label="Make one">{COMMAND[mode]}</Give>
    </ReadDialog>
  );
}
