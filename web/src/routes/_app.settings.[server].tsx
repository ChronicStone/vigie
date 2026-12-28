import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { serverPageFn } from "../fns/settings.ts";
import { Answer, Button, ButtonLink, Card, Chart, ChartGroup, Hole, Ident, Meter, Opens, CardPart, Cards, Rows, Total, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { count, rate, size } from "../lib/say.ts";
import { Facts, Give, ReadDialog } from "../settings/form.tsx";
import form from "../settings/form.module.css";
import css from "../settings/server.module.css";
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

/** As it was last time, so that nothing moves when the answer comes. `toFix`: for each, whether something is said beside its name. */
const FIRST = { toFix: [] as boolean[], isBackedUp: true, isQuiet: false, isFilling: false, refused: false };
const planOf = ({ store, room, backup, broken, waiting, refused, lastEventAt }: Server): typeof FIRST => ({
  isQuiet: isQuietSince(lastEventAt), isFilling: Boolean(waiting), refused: refused.length > 0,
  toFix: [...(store === "there" ? [] : [false]), ...(vigiesOwn(room) ? [false] : []), ...(backup.late ? [true] : []), ...broken.definitions.map(() => true), ...broken.secrets.map(() => true)],
  isBackedUp: !backup.late,
});
function Page({ data }: { data?: Server }) {
  const { toFix, isBackedUp, ...plan } = usePlan("server", data && planOf(data), FIRST);
  // The first time, nothing says before the answer that something is to fix: what stands under it comes there, and is not pushed down.
  return (
    <Cards>
      {toFix.length > 0 && (data ? <ToFix data={data} /> : <CardPart title="To fix"><Card>{toFix.map((isSaid, nth) => <Opens key={nth} name={<Hole w={96} />} side={isSaid ? <Hole w={130} /> : undefined} state={<Hole w={72} />} />)}</Card></CardPart>)}
      <Fragment key={String(toFix.length > 0)}><Events data={data} {...plan} />{plan.refused && <Refused rows={data?.refused} />}<Room data={data} /><Running data={data} />{isBackedUp && <Backup data={data} />}</Fragment>
    </Cards>
  );
}

const PLACES: Record<Server["broken"]["secrets"][number]["kind"], { side: string; to: string }> = {
  "sign-in": { side: "Sign-in", to: "/settings/security" },
  channel: { side: "Channel", to: "/settings/channels" },
  agent: { side: "Agent", to: "/alerts/triggers" },
  github: { side: "GitHub", to: "/settings/github" },
  codes: { side: "Two-factor", to: "/settings/people" },
};
/** The disk that events do not fill, once it is tight. What they fill has its way out in Room. */
const vigiesOwn = ({ disks }: Server["room"]) => disks.find(({ of, tight }) => of === "vigie" && tight);
/** What `vigie doctor` finds, each with the way to where it is put right. */
function ToFix({ data }: { data: Server }) {
  const { store, broken, mode, backup, room } = data;
  const [opened, setOpened] = useState<"store" | "disk" | "backup" | null>(null);
  const disk = vigiesOwn(room);
  return (
    // The line above every page says the same of the store: here is enough.
    <div data-away={store !== "there" || undefined}>
      <CardPart title="To fix">
        <Card>
          {store !== "there" && <Opens name="ClickHouse" state={store === "away" ? "Does not answer" : "Busy"} tone="bad" onOpen={() => setOpened("store")} />}
          {disk && <Opens name={DISKS.vigie} state={`${Math.floor((disk.size.used / disk.size.of) * 100)}% full`} tone="bad" onOpen={() => setOpened("disk")} />}
          {backup.late && <Opens name="Backup" side={BACKED_UP} state={backup.last === null ? "Never made" : `${counted(Math.floor((Date.now() - backup.last) / 86_400_000), "day")} old`} tone="bad" onOpen={() => setOpened("backup")} />}
          {broken.definitions.map(({ file }) => <Opens key={file} name={file} side="Definition" state="Did not load" tone="bad" render={<Go to="/settings/projects" />} />)}
          {broken.secrets.map(({ kind, name }) => <Opens key={`${kind} ${name}`} name={name} side={PLACES[kind].side} state="Secret unreadable" tone="bad" render={<Go to={PLACES[kind].to} />} />)}
        </Card>
        {opened === "backup" && <BackupDialog data={data} onClose={() => setOpened(null)} />}
        {opened === "disk" && (
          <ReadDialog title={DISKS.vigie} onClose={() => setOpened(null)} actions={<Button kind="primary" onClick={() => setOpened(null)}>Done</Button>}>
            <Give label="What fills it">{`${mode === "local" ? "" : "docker compose -f deploy/compose.yml exec vigie "}du -h -d 1 ${room.folder}`}</Give>
          </ReadDialog>
        )}
        {opened === "store" && (
          <ReadDialog title="ClickHouse" onClose={() => setOpened(null)} actions={<Button kind="primary" onClick={() => setOpened(null)}>Done</Button>}>
            {mode === "local" ? <Give label="Start it again">vigie up</Give> : <><Give label="What it says">docker compose -f deploy/compose.yml logs --tail 50 clickhouse</Give><Give label="Start it again">docker compose -f deploy/compose.yml restart clickhouse</Give></>}
          </ReadDialog>
        )}
      </CardPart>
    </div>
  );
}

/** The place of a Meter, as high as it is. */
const METER = <span className={css.meter}><Hole as="bar" w="100%" /></span>;
const EVENTS = { id: "events", label: "Events", tone: 1, fill: true } as const;
const QUIET = 5 * 60_000;
const isQuietSince = (last: number | null) => Boolean(last) && Date.now() - last! > QUIET;
const LAST_DAY: [number, number] = [Date.now() - 86_400_000, Date.now()];
/** Whether they arrive, and whether they are stored. */
function Events({ data, isQuiet, isFilling }: { data?: Server; isQuiet: boolean; isFilling: boolean }) {
  const { waiting, arrived, lastEventAt } = data ?? {};
  const end = arrived ? arrived.start + arrived.values.length * arrived.step : LAST_DAY[1];
  // Away, with nothing sent since: there is nothing to say of them.
  if (data && !waiting && !arrived) return null;
  return (
    <CardPart title="Events">
      <Card>
        {!data && isFilling && <Total value={undefined} unit={<Hole w={168} />}>{METER}</Total>}
        {waiting && (
          <Total value={count(waiting.rows)} unit={`waiting since ${when(waiting.since)}`} side={waiting.fullIn == null ? undefined : untilFull(Date.now() + waiting.fullIn)} wrong>
            <Meter value={waiting.part} of={1} bad label="How full their place on disk is" />
          </Total>
        )}
        {(!data || arrived) && (
          <>
            <Total value={arrived ? rate(arrived.perMinute) : <Hole w={72} as="figure" />} unit={arrived && "a minute"} side={!isQuiet ? undefined : data ? `Last one ${seen(lastEventAt!)}` : <Hole w={124} />} wrong />
            <ChartGroup period={arrived ? [arrived.start, end] : LAST_DAY} now={end}>{arrived ? <Chart title="Events a minute" quiet inset start={arrived.start} step={arrived.step} height={170} series={[{ ...EVENTS, values: arrived.values }]} /> : <Chart waiting title="Events a minute" quiet inset height={170} series={[EVENTS]} />}</ChartGroup>
          </>
        )}
      </Card>
    </CardPart>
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
  return <CardPart title="Refused" side="refused.ndjson"><Rows label="Refused by ClickHouse" columns={REFUSED} rows={rows} rowId={({ kind, why }) => `${kind} ${why}`} /></CardPart>;
}

type Size = { used: number; of: number };
type Place = { name: string; size: Size; /** Too little is left. */ tight: boolean; fullAt?: number | null; to?: string };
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
  { head: "What", width: "minmax(0, 1fr)", cell: ({ name, fullAt }) => <span className={css.place}><b className={form.strong}>{name}</b>{fullAt && <span className={form.bad}>{untilFull(fullAt)}</span>}</span> },
  { head: "Used", width: "minmax(0, 1fr)", slim: "under", waits: METER, cell: (one) => <Meter value={one.size.used} of={one.size.of} bad={one.tight} label={`${one.name}, used`} /> },
  { head: "Now", width: "170px", mid: "136px", align: "end", cell: (one) => <span className={css.now}><span className={one.tight ? form.bad : form.lit}>{size(one.size.used)}</span>{` of ${size(one.size.of)}`}</span> },
];
function Room({ data }: { data?: Server }) {
  return <CardPart title="Room"><Rows label="Room left" columns={ROOM} rows={data && placesOf(data)} rowId={({ name }) => name} open={({ to }) => (to ? <Go to={to} /> : undefined)} /></CardPart>;
}

type Program = { name: string; version: string; since: number };
const RUNNING: Column<Program>[] = [
  { head: "What", width: "minmax(0, 1fr)", cell: ({ name }) => <b className={form.strong}>{name}</b> },
  { head: "Version", width: "minmax(0, 1fr)", cell: ({ version }) => <Ident as="release">{version}</Ident> },
  { head: "Started", width: "180px", mid: "150px", slim: "88px", align: "end", cell: ({ since }) => when(since) },
];
function Running({ data }: { data?: Server }) {
  const rows = data && [{ name: "Vigie", ...data.runs.vigie }, ...(data.runs.store ? [{ name: "ClickHouse", ...data.runs.store }] : [])];
  return <CardPart title="Running"><Rows label="What runs" columns={RUNNING} rows={rows} rowId={({ name }) => name} /></CardPart>;
}

const BACKED_UP = "Accounts, alerts, settings";
const COMMAND = { local: "vigie backup", server: "docker compose -f deploy/compose.yml exec vigie vigie backup" };
function Backup({ data }: { data?: Server }) {
  const [opened, setOpened] = useState(false);
  return (
    <CardPart title="Backup">
      <Card><Opens name={BACKED_UP} state={data && (data.backup.last === null ? "None yet" : seen(data.backup.last))} onOpen={() => data && setOpened(true)} /></Card>
      {opened && data && <BackupDialog data={data} onClose={() => setOpened(false)} />}
    </CardPart>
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
