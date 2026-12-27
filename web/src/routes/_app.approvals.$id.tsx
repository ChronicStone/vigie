import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ProjectPermission } from "@server/access/permissions.ts";
import type { AskedJob } from "@server/api/agents-page.ts";
import type { Approval } from "@server/state/approvals.ts";
import { decideFn } from "../fns/approvals.ts";
import { approvalPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Code, columnsOf, Feed, FeedItem, Hole, Ident, Meter, ObjectHeader, Pairs, Sheet, Split, State, Table, Tag, type Columns, type Kind, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { length } from "../lib/say.ts";
import { runTo } from "../jobs/links.ts";
import { useDo } from "../settings/again.tsx";
import { nameOf, wishOf } from "../settings/agent-dialog.tsx";
import { Line, Person, Wrong } from "../settings/bits.tsx";
import css from "../settings/settings.module.css";
import { hour, left, moment, seen } from "../settings/words.ts";
import { PageName } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";

export const Route = createFileRoute("/_app/approvals/$id")({ component: ApprovalPage });

type Asked = Awaited<ReturnType<typeof approvalPageFn>>;

const AGENTS = { label: "Agents", to: "/settings/agents" };

function ApprovalPage() {
  const { id } = Route.useParams();
  const asked = useFn(approvalPageFn, { id }, { refetchInterval: 5_000 });
  return (
    <>
      <PageName up={AGENTS}>{asked.data?.says ?? "Approval"}</PageName>
      <Answer of={asked} waiting={<Request key={id} id={id} />}>{(request) => <Request key={id} id={id} request={request} />}</Answer>
    </>
  );
}

/** What it is about, for its drawing. */
const ABOUT: Partial<Record<ProjectPermission, { kind: Kind; things: string }>> = {
  "tasks:act": { kind: "queue", things: "Jobs" },
  "issues:write": { kind: "issue", things: "Issues" },
  "alerts:write": { kind: "bell", things: "The alert" },
  "incidents:write": { kind: "alert", things: "What everyone will read" },
  "dashboards:write": { kind: "boards", things: "Panels" },
  "releases:write": { kind: "run", things: "The release" },
};

function useClock(every: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(beat);
  }, [every]);
  return now;
}
const clock = (ms: number) => ms >= 3_600_000 ? length(ms) : `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

const SAYS: Record<Exclude<Approval["status"], "waiting">, string> = { approved: "Allowed", refused: "Refused", used: "Allowed, and done", expired: "Too late" };

/** The blocks of a request, and how long each is. Never what it says. */
const planOf = ({ permission, jobs, change, looked, why, waiting, status, arguments: args }: Asked) => ({ permission: permission as ProjectPermission | undefined, jobs: jobs.length > 0, items: change.items?.length ?? 0, looked: looked.length, lines: JSON.stringify(args, null, 2).split("\n").length, why: Boolean(why), also: waiting.length > 0, isOpen: status === "waiting" });
/** `request` left out: it waits, with the blocks of the last one. */
function Request({ id, request }: { id: string; request?: Asked }) {
  const plan = usePlan("approval", request && planOf(request), { permission: undefined, jobs: false, items: 0, looked: 0, lines: 4, why: true, also: false, isOpen: true });
  const { says, why, status = "waiting", tool, permission = plan.permission, agent, change, jobs = [], looked = [], waiting = [], person, project, environment, asked = 0, expires = 0 } = request ?? {};
  const now = useClock(1000);
  const decide = useDo(decideFn);
  const [answered, setAnswered] = useState<"yes" | "no" | null>(null);
  const isOpen = request ? status === "waiting" && expires > now : plan.isOpen;
  const { kind, things } = (permission && ABOUT[permission]) ?? { kind: "settings", things: "What changes" };
  const answer = (yes: boolean) => { setAnswered(yes ? "yes" : "no"); decide.run({ id, yes }); };
  const items = change?.items ?? [];
  const about = request && pageOf(request.arguments);
  const call = <Block span={12} kind="run" title="Exact call" actions={about && <ButtonLink kind="quiet" render={<Go to={about} />}>Open it</ButtonLink>}>{request ? <Code lang="ts">{`${tool}(${JSON.stringify(request.arguments, null, 2)})`}</Code> : <Code lang="ts" waiting={plan.lines} />}</Block>;
  const title = request ? things : <Hole w={72} />;
  const what = plan.jobs ? (
    <Block span={12} kind={kind} title={title} meta={request && jobs.length}><Table label="Jobs" columns={jobsColumns(now, Math.max(1, ...jobs.map(({ at }) => now - at)))} rows={request && jobs} rowId={(job) => job.id} fit empty="" /></Block>
  ) : plan.items > 0 ? (
    <Block span={12} kind={kind} title={title} meta={items.length > 1 ? items.length : undefined}>
      {!request && Array.from({ length: plan.items }, (_, i) => <Line key={i} name={<Hole w={160} />} />)}
      {items.map((item, i) => (item.startsWith("{") ? <Code key={i} lang="json">{pretty(item)}</Code> : <Line key={i} name={item} />))}
    </Block>
  ) : null;
  return (
    <>
      <ObjectHeader
        kind={kind}
        as={kind === "issue" ? "text" : undefined}
        name={says}
        tag={!request ? <Hole w={72} as="tag" /> : <>{request.after && <Tag tone="quiet">{request.session?.pull ? `After #${request.session.pull}` : "After the fix"}</Tag>}<Tag tone="quiet">{isOpen ? `${clock(expires - now)} left` : status === "waiting" ? SAYS.expired : (request.outcome ?? SAYS[status])}</Tag></>}
        actions={!request ? isOpen && <><Hole w={72} as="control" /><Hole w={92} as="control" /></> : isOpen && <><Button working={decide.working && answered === "no"} disabled={decide.working} onClick={() => answer(false)}>Refuse</Button><Button kind="primary" working={decide.working && answered === "yes"} disabled={decide.working} onClick={() => answer(true)}>{request.session ? "Allow" : "Allow once"}</Button></>}
      />
      <Wrong>{decide.wrong}</Wrong>
      <Split
        label="Who asks"
        rail={
          <>
            <Block kind="agent" title={agent ? nameOf({ client: { id: "", ...agent } }) : <Hole w={96} />} meta={agent?.name ? agent.host : undefined}>
              {request ? <Pairs rows={[["Asks for", <Person key="person" name={person!} />], ["Changes", `${project}, ${environment}`], why ? ["Why", why] : null, ["Asked", moment(asked)]]} /> : <Pairs waiting={["Asks for", "Changes", ...(plan.why ? ["Why"] : []), "Asked"]} />}
            </Block>
            {what && call}
            {plan.looked > 0 && <Block kind="clock" title="It looked at">{!request ? <Feed waiting={plan.looked} /> : <Feed>{looked.map(({ at, says: it, asked: exactly, kind: of, to }) => <FeedItem key={`${at}${it}`} at={hour(at)} kind={LOOKS[of] ?? "find"}>{to ? <Go to={to} className={css.quietLink}>{it}</Go> : it}{exactly && <>{" "}<Ident>{exactly}</Ident></>}</FeedItem>)}</Feed>}</Block>}
            {plan.also && <AlsoWaiting waiting={request && waiting} />}
          </>
        }
      >
        <Sheet>{what ?? call}</Sheet>
      </Split>
      {decide.again}
    </>
  );
}

const PAGES: Record<string, string> = { problem: "/issues", alert: "/alerts", dashboard: "/dashboards" };
/** The page of the one thing the call is about, to see it before answering. */
function pageOf(args: Approval["arguments"]) {
  const id = args && typeof args === "object" && !Array.isArray(args) ? args.id : undefined;
  const [, kind, value] = (typeof id === "string" && /^(\w+):(.+)$/.exec(id)) || [];
  return kind && value && PAGES[kind] ? `${PAGES[kind]}/${encodeURIComponent(value)}` : null;
}

const LOOKS: Record<string, Kind> = { now: "home", provider: "provider", job: "queue", run: "run", runs: "run", logs: "logs", traces: "traces", problem: "issue", problems: "issue", alert: "alert", alerts: "alert", release: "release", releases: "release", service: "service", services: "service", compare: "chart", sql: "database" };
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };

const job = columnsOf<AskedJob>();
const STANDS: Record<AskedJob["state"], string> = { waiting: "Waiting", scheduled: "Planned", running: "Running", held: "Held", failed: "Failed", done: "Finished", skipped: "Nothing to do", cancelled: "Cancelled", "": "" };
/** The longest without a try first: how long each has waited is what says whether to hurry. */
const jobsColumns = (now: number, longest: number): Columns<AskedJob> => [
  job.accessor((one) => one.about || one.id, { id: "job", header: "Job", cell: ({ row: { original }, getValue }) => <Go to={runTo(original.id)} className={css.quietLink}><Ident>{getValue()}</Ident></Go>, meta: { width: "minmax(120px, 1fr)", phone: "minmax(110px, 1fr)" } }),
  job.accessor("customer", { header: "Customer", meta: { width: "minmax(140px, 1.4fr)", phone: false } }),
  job.accessor((one) => STANDS[one.state], { id: "state", header: "State", cell: ({ row: { original: { state } }, getValue }) => state && <State tone={state === "held" || state === "failed" ? "bad" : "quiet"}>{getValue()}</State>, meta: { width: "minmax(110px, 0.6fr)", phone: "96px" } }),
  job.accessor("at", { header: "Last try", cell: ({ getValue }) => <span className={css.life}><Meter value={now - getValue()} of={longest} label="Since its last try" /><span>{seen(getValue(), now).replace(" ago", "")}</span></span>, meta: { width: "minmax(160px, 1fr)", phone: "minmax(96px, 1fr)" } }),
];

const also = columnsOf<Approval>();
const ALSO: Columns<Approval> = [
  also.accessor(wishOf, { id: "what", header: "Wants to", cell: ({ getValue }) => <span title={getValue()}>{getValue()}</span>, meta: { width: "minmax(120px, 1fr)", phone: "minmax(120px, 1fr)" } }),
  also.accessor("expires", { header: "Left", cell: ({ getValue }) => <span className={css.quiet}>{left(getValue())}</span>, meta: { width: "80px", align: "end" } }),
];
function AlsoWaiting({ waiting }: { waiting: Approval[] | undefined }) {
  const go = useGo();
  return <Block kind="alert" title="Also waiting" meta={waiting?.length}><Table label="Also waiting" columns={ALSO} rows={waiting} rowId={({ id }) => id} onOpen={(id) => go(`/approvals/${id}`)} fit bare empty="" /></Block>;
}
