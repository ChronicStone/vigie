import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { serverPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, ChartAfter, ChartGroup, Filled, Hole, type Kind, Measure, Parts, Read, Sheet, type ThingProps, Things, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { count, rate, size } from "../lib/say.ts";
import { Facts, Give, ReadDialog } from "../settings/form.tsx";
import { counted, inWords, left, moment, seen, when } from "../settings/words.ts";
import { Go } from "../shell/go.tsx";

export const Route = createFileRoute("/_app/settings/server")({ component: ServerPage });

type Server = Awaited<ReturnType<typeof serverPageFn>>;

/** Asked again by itself: whoever has it open while ClickHouse is away waits for it to be back. */
const AGAIN = 10_000;
function ServerPage() {
  const asked = useFn(serverPageFn, undefined, { refetchInterval: AGAIN });
  return <Answer of={asked} waiting={<Page at={0} />}>{(data) => <Page data={data} at={asked.dataUpdatedAt} />}</Answer>;
}

/** As it was last time, so that nothing moves when the answer comes. */
const FIRST = { toFix: 0, rooms: ["Disk", "Memory of ClickHouse", "Memory of Vigie"], isHeard: true, isBackedUp: true, isQuiet: false, isFilling: false, refused: false };
const planOf = (data: Server, at: number): typeof FIRST => ({
  toFix: troublesOf(data, at).length, rooms: placesOf(data).map(({ name }) => name), isHeard: Boolean(data.waiting || data.arrived), isBackedUp: !data.backup.late,
  isQuiet: Boolean(data.lastEventAt && at - data.lastEventAt > QUIET), isFilling: Boolean(data.waiting), refused: data.refused.length > 0,
});
function Page({ data, at }: { data?: Server; /** When it answered. */ at: number }) {
  const { toFix, rooms, isHeard, isBackedUp, isQuiet, isFilling, refused } = usePlan("server", data && planOf(data, at), FIRST);
  const events = isHeard && <Events data={data} isQuiet={isQuiet} isFilling={isFilling} />;
  const running = <Running data={data} beside={isBackedUp} />;
  return (
    <>
      {toFix > 0 && events ? <Sheet beside><Parts>{events}</Parts><Parts><ToFix data={data} at={at} /></Parts></Sheet> : <Sheet>{events}{toFix > 0 && <ToFix data={data} at={at} />}</Sheet>}
      <Sheet>{rooms.map((name) => <Room key={name} name={name} place={data && placesOf(data).find((place) => place.name === name)} of={rooms.length} />)}</Sheet>
      {refused && <Sheet><Refused rows={data?.refused} /></Sheet>}
      {isBackedUp ? <Sheet beside><Parts>{running}</Parts><Parts><Backup data={data} /></Parts></Sheet> : <Sheet>{running}</Sheet>}
    </>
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
type Opened = "store" | "disk" | "backup";
type Trouble = { id: string; icon: Kind; name: string; under: string; /** What to do about it is said here, or on another page. */ says?: Opened; to?: string };
const FILES = 3;
/** What `vigie doctor` finds, each with the way to where it is put right. */
function troublesOf({ store, room, backup, broken }: Server, at: number): Trouble[] {
  // One mistake in what they share stops them all: that is one thing to put right.
  const files = broken.definitions.length > FILES ? [counted(broken.definitions.length, "file")] : broken.definitions.map(({ file }) => file);
  const disk = vigiesOwn(room);
  return [
    ...(store === "there" ? [] : [{ id: "store", icon: "database", name: "ClickHouse", under: store === "away" ? "Does not answer" : "Busy", says: "store" } as const]),
    ...(disk ? [{ id: "disk", icon: "database", name: DISKS.vigie, under: `${Math.floor((disk.size.used / disk.size.of) * 100)}% full`, says: "disk" } as const] : []),
    ...(backup.late ? [{ id: "backup", icon: "clock", name: "Backup", under: backup.last === null ? "Never made" : `${counted(Math.floor((at - backup.last) / DAY), "day")} old`, says: "backup" } as const] : []),
    ...files.map((file) => ({ id: file, icon: "file", name: file, under: "Did not load", to: "/settings/projects" }) as const),
    ...broken.secrets.map(({ kind, name }) => ({ id: `${kind} ${name}`, icon: "key", name, under: `${PLACES[kind].side}, secret unreadable`, to: PLACES[kind].to }) as const),
  ];
}
function ToFix({ data, at }: { data?: Server; at: number }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const troubles = data && troublesOf(data, at);
  const close = () => setOpened(null);
  const done = <Button kind="primary" onClick={close}>Done</Button>;
  const [isLocal, run] = [data?.mode === "local", "docker compose -f deploy/compose.yml"];
  return (
    <Block fills kind="alert" tone={troubles && "bad"} title="To fix" meta={troubles?.length}>
      <Things label="To fix" rows={troubles} rowId={({ id }) => id} icon="database" thing={({ icon, name, under, says, to }) => ({ icon, name, under, tone: "wrong", end: says ? <Button onClick={() => setOpened(says)}>Open</Button> : <ButtonLink render={<Go to={to!} />}>Open</ButtonLink> })} />
      {data && opened === "backup" && <BackupDialog data={data} onClose={close} />}
      {data && opened === "disk" && <ReadDialog title={DISKS.vigie} onClose={close} actions={done}><Give as="bash" label="What fills it">{`${isLocal ? "" : `${run} exec vigie `}du -h -d 1 ${data.room.folder}`}</Give></ReadDialog>}
      {opened === "store" && <ReadDialog title="ClickHouse" onClose={close} actions={done}>{isLocal ? <Give as="bash" label="Start it again">vigie up</Give> : <><Give as="bash" label="What it says">{`${run} logs --tail 50 clickhouse`}</Give><Give as="bash" label="Start it again">{`${run} restart clickhouse`}</Give></>}</ReadDialog>}
    </Block>
  );
}

const EVENTS = { id: "events", label: "Events", tone: 1 } as const;
const QUIET = 5 * 60_000;
const DAY = 86_400_000;
/** Whether they arrive, and whether they are stored. */
function Events({ data, isQuiet, isFilling }: { data?: Server; isQuiet: boolean; isFilling: boolean }) {
  const { waiting, arrived, lastEventAt } = data ?? {};
  const now = useNow();
  const end = arrived ? arrived.start + arrived.values.length * arrived.step : now;
  const chart = { title: "Events a minute", kind: "count", combine: "mean", quiet: true, inset: true, height: 152 } as const;
  return (
    <Block fills kind="chart" title="Events" meta="Last 24 h">
      {(data ? waiting : isFilling) && <Filled tall bad={Boolean(waiting)} figure={waiting ? count(waiting.rows) : undefined} label={waiting ? `waiting since ${when(waiting.since)}` : undefined} aside={waiting?.fullIn == null ? undefined : untilFull(now + waiting.fullIn, now)} part={waiting?.part} />}
      {(!data || arrived) && (
        <>
          <Measure small value={arrived && rate(arrived.perMinute)} label="a minute now" aside={!isQuiet ? undefined : data ? <strong>{`Last one ${seen(lastEventAt!)}`}</strong> : <Hole w={124} />} />
          <ChartGroup period={[arrived ? arrived.start : now - DAY, end]} now={end}>{arrived ? <ChartAfter {...chart} format={rate} start={arrived.start} step={arrived.step} series={[{ ...EVENTS, values: arrived.values }]} /> : <ChartAfter waiting {...chart} series={[EVENTS]} />}</ChartGroup>
        </>
      )}
    </Block>
  );
}

type Refusal = Server["refused"][number];
const KINDS: Record<Refusal["kind"], string> = { traces: "Traces", logs: "Logs", metrics: "Metrics", visits: "Visits" };
const WHY: Record<Refusal["why"], string> = { number: "Wrong number", long: "Text too long", type: "Wrong type", days: "Too many days", unreadable: "Unreadable" };
const DRAWN: Record<Refusal["kind"], Kind> = { traces: "traces", logs: "logs", metrics: "chart", visits: "browser" };
/** What ClickHouse will never take. The events themselves are in that file, on the server. */
function Refused({ rows }: { rows: Refusal[] | undefined }) {
  const thing = ({ kind, why, n, last }: Refusal): ThingProps => ({ icon: DRAWN[kind], tone: "soon", name: KINDS[kind], under: WHY[why], lanes: [["How many", <b key="n">{counted(n, "event")}</b>], ["Last one", `Last one ${when(last)}`]], phone: { end: <><b>{count(n)}</b>{when(last)}</> } });
  return <Block kind="file" title="Refused" meta="refused.ndjson"><Things label="Refused by ClickHouse" rows={rows} rowId={({ kind, why }) => `${kind} ${why}`} lanes={[300, 180, 600]} icon="alert" thing={thing} /></Block>;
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
const untilFull = (at: number, now: number) => (at <= now ? "Full" : `Full in ${left(at, now)}`);
const SPANS: Record<number, 3 | 4 | 6> = { 2: 6, 3: 4, 4: 3 };
/** One place that fills up. */
function Room({ name, place, of }: { name: string; place?: Place; of: number }) {
  const now = useNow();
  const { size: held, tight, fullAt, to } = place ?? {};
  return (
    <Block span={SPANS[of]} kind={name.startsWith("Memory") ? "module" : "database"} tone={tight ? "bad" : undefined} title={name} link={to ? <Go to={to} /> : undefined}>
      <Filled tall bad={tight} figure={held && size(held.used)} label={held && `of ${size(held.of)}`} aside={fullAt ? untilFull(fullAt, now) : undefined} part={held && held.used / held.of} />
    </Block>
  );
}

type Program = { name: string; icon: Kind; version: string; /** The one that is out. */ newer?: string | null; since: number; /** Only Vigie: ClickHouse comes with it. */ open?: () => void };
/** The name, then what is known of it. */
const LANES = { wide: [300, 790], beside: [300, 380] };
function Running({ data, beside }: { data?: Server; beside: boolean }) {
  const [opened, setOpened] = useState(false);
  const rows: Program[] | undefined = data && [{ name: "Vigie", icon: "antenna", ...data.runs.vigie, open: () => setOpened(true) }, ...(data.runs.store ? [{ name: "ClickHouse", icon: "database", ...data.runs.store } as const] : [])];
  const thing = ({ name, icon, version, newer, since, open }: Program): ThingProps => ({ icon, name, open, under: `Version ${shortRelease(version)}${newer ? `, ${newer} is out` : ""}`, lanes: [["Since", `Started ${inWords(since)}`]], phone: { end: when(since) } });
  return <Block kind="service" title="Running" meta={rows?.length}><Things label="What runs" rows={rows} rowId={({ name }) => name} lanes={LANES[beside ? "beside" : "wide"]} icon="database" thing={thing} />{opened && data && <VersionDialog data={data} onClose={() => setOpened(false)} />}</Block>;
}
/** Vigie calls nobody, so what is out is asked by the command, on the server, which leaves a word of it. */
const UPDATES = { local: [["Start the newest", "npx @vigiejs/cli@latest"]], server: [["Look for a new version", "deploy/update.sh --check"], ["Update", "deploy/update.sh"]] } as const;
/** A new major version has to be named. */
const updateTo = (newer: string, running: string) => [`Update to ${newer}`, `deploy/update.sh${newer.split(".")[0] === running.split(".")[0] ? "" : ` ${newer}`}`] as const;
function VersionDialog({ data: { runs: { vigie }, mode }, onClose }: { data: Server; onClose: () => void }) {
  const newer = mode === "server" && vigie.newer;
  return (
    <ReadDialog title="Vigie" onClose={onClose} actions={<><ButtonLink render={<a href="https://vigie.chronicstone.dev/docs/self-host/update" target="_blank" rel="noreferrer" />}>Automatic updates</ButtonLink><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <Facts rows={[["Version", vigie.version], ["Started", moment(vigie.since)]]} />
      {(newer ? [updateTo(newer, vigie.version)] : UPDATES[mode]).map(([label, command]) => <Give key={label} as="bash" label={label}>{command}</Give>)}
    </ReadDialog>
  );
}

const BACKED_UP = "Accounts, alerts, settings";
const COMMAND = { local: "vigie backup", server: "docker compose -f deploy/compose.yml exec vigie vigie backup" };
function Backup({ data }: { data?: Server }) {
  const [opened, setOpened] = useState(false);
  const rows = data && [data.backup];
  return (
    <Block fills kind="clock" title="Backup">
      <Things label="Backup" rows={rows} rowId={({ folder }) => folder} icon="clock" thing={({ last }) => ({ icon: "clock", name: BACKED_UP, under: last === null ? "None yet" : seen(last), open: () => setOpened(true) })} />
      {opened && data && <BackupDialog data={data} onClose={() => setOpened(false)} />}
    </Block>
  );
}
function BackupDialog({ data: { backup: { last, folder }, mode }, onClose }: { data: Server; onClose: () => void }) {
  return (
    <ReadDialog title="Backup" onClose={onClose} actions={<><ButtonLink render={<a href="https://vigie.chronicstone.dev/docs/self-host/backups" target="_blank" rel="noreferrer" />}>Each day</ButtonLink><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <Facts rows={[["Last one", last === null ? "None yet" : moment(last)], ["Kept in", <Read key="folder">{folder}</Read>]]} />
      <Give as="bash" label="Make one">{COMMAND[mode]}</Give>
    </ReadDialog>
  );
}
