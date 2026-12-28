import type { FirstEvent, Part } from "@server/api/connect.ts";
import type { arrivalsFn } from "../fns/connect.ts";
import { Block, ButtonLink, Chart, ChartGroup, type Columns, columnsOf, Ident, Measure, Pairs, Read, State, Table, Tag } from "../kit/index.ts";
import { Go, useGo } from "../lib/go.tsx";
import * as say from "../lib/say.ts";
import { envLabel } from "../lib/scope.ts";
import { toOf } from "../lib/subject.ts";
import css from "./connect.module.css";

type Arrivals = Awaited<ReturnType<typeof arrivalsFn>>;
type Refusal = Arrivals["refusals"][number];

/** The kinds of what an app sends, what to do to have each, and what its first one is. */
const PARTS: readonly { part: Part; name: string; missing: string; first?: FirstEvent["kind"] }[] = [
  { part: "visits", name: "Visits", missing: "Open a page", first: "page" },
  { part: "requests", name: "Requests", missing: "Call a route", first: "request" },
  { part: "database", name: "Database", missing: "Run a query", first: "database" },
  { part: "logs", name: "Logs", missing: "Write a line", first: "log" },
  { part: "jobs", name: "Jobs", missing: "Run a job", first: "job" },
  { part: "releases", name: "Releases", missing: "service.version" },
  { part: "customers", name: "Customers", missing: "user.id" },
];
const [STEP, STEPS] = [15_000, 40];

type Arrives = (typeof PARTS)[number] & { isHere: boolean; seen?: FirstEvent };
const part = columnsOf<Arrives>();
const ARRIVES: Columns<Arrives> = [
  part.accessor("name", { header: "What", cell: ({ row: { original } }) => <State tone={original.isHere ? "good" : "open"}><span className={css.name}>{original.name}</span></State>, meta: { width: "minmax(104px, 1fr)" } }),
  part.accessor("missing", { header: "To have it", cell: ({ row: { original: { isHere, missing, seen } } }) => <span className={css.quiet}>{seen ? <Read>{seen.name}</Read> : !isHere && <Read>{missing}</Read>}</span>, meta: { width: "minmax(0, 2fr)", align: "end" } }),
];

const WHY: Record<Refusal["why"], string> = { none: "The app sent no key", unknown: "No key like this here", revoked: "Revoked", ended: "Ended", other: "This key does not send" };

/** What reached Vigie since the page was opened. It asks by itself, nobody presses a button. */
export function Arrival({ name, data, now, after }: { name: string; data: Arrivals | undefined; now: number; /** When its key was made: what was refused before is over. */ after: number }) {
  const go = useGo();
  const came = data?.came;
  const rows = PARTS.map((one): Arrives => { const isHere = came?.parts.includes(one.part) ?? false; return { ...one, isHere, seen: isHere ? came?.seen.find(({ kind }) => kind === one.first) : undefined }; });
  const parts = <Block kind="boards" title="Arrives" meta={`${came?.parts.length ?? 0} of ${PARTS.length}`}><Table label="What arrives" columns={ARRIVES} rows={rows} rowId={({ part: id }) => id} onOpen={(id) => { const trace = rows.find((one) => one.part === id)?.seen?.trace; if (trace) go(toOf({ is: "trace", id: trace }).to, { env: came?.environment }); }} fit bare empty="" /></Block>;
  const start = now - STEPS * STEP;
  // It listens: the light runs to Now, where the first event will be drawn.
  const drawn = <ChartGroup period={[start, now]} now={now}>{came ? <Chart title="Events" kind="bars" quiet series={[{ id: "events", label: "Events", tone: 1, told: true, values: came.values }]} start={start} step={STEP} /> : <Chart waiting title="Events" kind="bars" quiet />}</ChartGroup>;
  if (came) return (
    <>
      <Block kind="service" first fills title={came.service} meta={`${envLabel(came.environment)}, since ${say.clock(came.first)}`} actions={<ButtonLink kind="primary" render={<Go to={came.parts.includes("visits") ? "/web" : toOf({ is: "service", name: came.service }).to} search={{ env: came.environment }} />}>Open</ButtonLink>}>
        <Measure main value={say.count(came.events, "short")} label={came.events === 1 ? "event" : "events"} aside={`last ${say.clock(came.last, "second")}`} />
        {drawn}
      </Block>
      {parts}
    </>
  );
  const refusal = data?.refusals.find(({ last }) => last > after);
  const nothing = <><Measure main value={data && "0"} label="events" />{drawn}</>;
  if (!refusal) return <><Block kind="service" fills title={name || "Your app"} meta="listening">{nothing}</Block>{parts}</>;
  return (
    <>
      <Block kind="service" tone="bad" first fills title={refusal.name ?? (name || "Your app")} tag={<Tag>{refusal.why === "none" ? "No key" : "Key refused"}{refusal.times > 1 && `, ${say.often(refusal.times)}`}</Tag>}>{nothing}</Block>
      <Block kind="key" title="Received">
        <Pairs rows={[
          refusal.key !== "" && ["Key", <Ident key="key">{refusal.key}</Ident>],
          ["State", `${WHY[refusal.why]}${refusal.at !== null && refusal.why !== "other" ? ` ${say.day(refusal.at)}` : ""}`],
          refusal.from !== null && ["From", <Ident key="from">{refusal.from}</Ident>],
          ["Last", say.clock(refusal.last, "second")],
        ]} />
      </Block>
    </>
  );
}
