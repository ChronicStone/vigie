import type { FirstEvent, Part } from "@server/api/connect.ts";
import type { arrivalsFn } from "../fns/connect.ts";
import { Block, ButtonLink, type Columns, columnsOf, Ident, type Kind, Measure, Named, Pairs, Read, State, StepArea, Table, Tag } from "../kit/index.ts";
import { Go, useGo } from "../lib/go.tsx";
import * as say from "../lib/say.ts";
import { envLabel } from "../lib/scope.ts";
import { toOf } from "../lib/subject.ts";
import css from "./connect.module.css";

type Arrivals = Awaited<ReturnType<typeof arrivalsFn>>;
type Refusal = Arrivals["refusals"][number];

/** The kinds of what an app sends, and what to add to have each. */
const PARTS: readonly { part: Part; name: string; missing: string }[] = [
  { part: "visits", name: "Visits", missing: "Open a page of your site" },
  { part: "requests", name: "Requests", missing: "Call one of its routes" },
  { part: "database", name: "Database", missing: "Send its traces" },
  { part: "logs", name: "Logs", missing: "Write a line in the log" },
  { part: "jobs", name: "Jobs", missing: "Run a job" },
  { part: "releases", name: "Releases", missing: "Send service.version" },
  { part: "customers", name: "Customers", missing: "Send user.id" },
];
const KIND: Record<FirstEvent["kind"], Kind> = { page: "browser", request: "service", job: "queue", database: "database", span: "steps", log: "logs" };
const TALL = 84;

const event = columnsOf<FirstEvent & { id: string }>();
const FIRST: Columns<FirstEvent & { id: string }> = [
  event.accessor("at", { header: "At", cell: ({ getValue }) => <span className={css.quiet}>{say.clock(getValue(), "second")}</span>, meta: { width: "104px" } }),
  event.accessor("name", { header: "What", cell: ({ row: { original } }) => <Named kind={KIND[original.kind]}>{original.name}</Named>, meta: { width: "minmax(0, 1fr)" } }),
  event.accessor("took", { header: "Took", cell: ({ row: { original } }) => (original.kind === "log" ? "" : say.length(original.took)), meta: { width: "88px", align: "end" } }),
];
const part = columnsOf<(typeof PARTS)[number] & { here: boolean }>();
const ARRIVES: Columns<(typeof PARTS)[number] & { here: boolean }> = [
  part.accessor("name", { header: "What", cell: ({ row: { original } }) => <State tone={original.here ? "good" : "quiet"}>{original.name}</State>, meta: { width: "minmax(0, 1fr)" } }),
  part.accessor("missing", { header: "To have it", cell: ({ row: { original } }) => <span className={css.quiet}>{original.here ? "" : <Read>{original.missing}</Read>}</span>, meta: { width: "minmax(0, 1.4fr)", align: "end" } }),
];

const WHY: Record<Refusal["why"], string> = { none: "The app sent no key", unknown: "No key like this here", revoked: "Revoked", ended: "Ended", other: "This key does not send" };

/** What reached Vigie since the page was opened. It asks by itself, nobody presses a button. */
export function Arrival({ name, data, after }: { name: string; data: Arrivals | undefined; /** When its key was made: what was refused before is over. */ after: number }) {
  const go = useGo();
  const came = data?.came;
  const parts = <Block kind="boards" title="Arrives" meta={`${came?.parts.length ?? 0} of ${PARTS.length}`}><Table label="What arrives" columns={ARRIVES} rows={PARTS.map((one) => ({ ...one, here: came?.parts.includes(one.part) ?? false }))} rowId={({ part: id }) => id} fit bare empty="" /></Block>;
  if (came) return (
    <>
      <Block kind="service" title={came.service} meta={`${envLabel(came.environment)}, connected ${say.clock(came.first)}`} actions={<ButtonLink kind="primary" render={<Go to={came.parts.includes("visits") ? "/web" : toOf({ is: "service", name: came.service }).to} search={{ env: came.environment }} />}>Open</ButtonLink>}>
        <Measure value={say.count(came.events, "short")} label={came.events === 1 ? "event" : "events"} aside={`last ${say.clock(came.last, "second")}`} />
        <StepArea values={came.values} height={TALL} />
      </Block>
      <Block kind="clock" title="First events"><Table label="First events" columns={FIRST} rows={came.seen.map((one, index) => ({ ...one, id: String(index) }))} rowId={({ id }) => id} onOpen={(id) => { const { trace } = came.seen[Number(id)]!; if (trace) go(toOf({ is: "trace", id: trace }).to, { env: came.environment }); }} fit bare empty="" /></Block>
      {parts}
    </>
  );
  const refusal = data?.refusals.find(({ last }) => last > after);
  // It listens: the line is where the first event will be drawn.
  const nothing = <><Measure value={data && "0"} label="events" /><StepArea waiting height={TALL} /></>;
  if (!refusal) return <><Block kind="service" title={name || "Your app"} meta="listening">{nothing}</Block>{parts}</>;
  return (
    <>
      <Block kind="service" tone="bad" title={refusal.name ?? (name || "Your app")} tag={<Tag>{refusal.why === "none" ? "No key" : "Key refused"}{refusal.times > 1 && `, ${say.often(refusal.times)}`}</Tag>}>{nothing}</Block>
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
