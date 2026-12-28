import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { AgentRow } from "@server/api/agents-page.ts";
import type { Approval } from "@server/state/approvals.ts";
import { approvalsWaitingFn } from "../fns/approvals.ts";
import { agentsPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Card, Empty, EmptyToCome, Face, Hole, Parts, PixelIcon, Rows, usePlan, type Column } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import type { Project } from "../settings/access.ts";
import { AgentDialog, ConnectAgent, mayOf, nameOf, wishOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { useStarted, startedRow } from "../settings/started.tsx";
import { left } from "../settings/words.ts";
import { CardToCome } from "../settings/to-come.tsx";

const search = z.object({
  /** The agent that is open. */
  agent: z.string().optional().catch(undefined),
  /** Comes to connect one. */
  connect: z.boolean().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/settings/agents")({ validateSearch: search, component: AgentsPage });

const MARK = <PixelIcon kind="agent" size={18} plain />;
export type Agents = Awaited<ReturnType<typeof agentsPageFn>>;

function AgentsPage() {
  const asked = useFn(agentsPageFn, undefined);
  const page = (data?: Agents) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

function Page({ data }: { data: Agents | undefined }) {
  const { at: { agent: at, connect }, step } = useAddress(Route);
  const { agents, projects = [], canConnect } = data ?? {};
  const plan = usePlan("agents", data && { canConnect: data.canConnect, length: data.agents.length }, { canConnect: true, length: 0 });
  const here = agents?.find(({ id }) => id === at);
  const why = data?.server === "off" || data?.rules?.agents === "off" || !data?.rules ? "Agents may do nothing here" : "Agents sign in over HTTPS only";
  const columns: Column<AgentRow>[] = [
    { head: "Agent", width: "minmax(0, 1.2fr)", slim: "minmax(0, 1fr)", cell: (agent) => <span className={form.who}>{MARK}<b className={form.strong}>{nameOf(agent)}</b></span>, waits: <span className={form.who}>{MARK}<Hole w={112} /></span> },
    { head: "For", width: "minmax(0, 1fr)", slim: false, cell: ({ person }) => person.name },
    { head: "May", width: "minmax(0, 0.8fr)", mid: "minmax(0, 1fr)", slim: "under", cell: (agent) => <span className={form.lit}>{mayOf(agent)}</span> },
    { head: "Where", width: "minmax(0, 1fr)", mid: false, cell: (agent) => whereOf(agent, projects) },
    { head: "Ends", width: "96px", cell: ({ expires }) => `${left(expires)} left` },
  ];
  return (
    <Parts>
      <Waiting projects={projects} />
      <Block kind="agent" title="Agents" actions={plan.canConnect && <Button onClick={() => step({ connect: true })}>Connect an agent</Button>}>
        {(agents ?? plan).length ? <Rows label="Connected agents" columns={columns} rows={agents} waiting={plan.length} rowId={({ id }) => id} open={({ id }) => () => step({ agent: id })} /> : !agents ? <EmptyToCome /> : <Empty>{canConnect ? "No agent is connected" : why}</Empty>}
      </Block>
      <Started />
      {here && <AgentDialog agent={here} where={whereOf(here, projects)} onClose={() => step({ agent: undefined })} />}
      {data && connect && canConnect && <ConnectAgent url={data.url} onClose={() => step({ connect: undefined })} />}
    </Parts>
  );
}

/** Those that Vigie starts by itself. When it does is in Triggers. */
function Started() {
  const { isMine, started } = useStarted();
  const { n } = usePlan("agents that Vigie starts", started && { n: started.length }, { n: 0 });
  if (!isMine) return null;
  return <Block kind="antenna" title="Started by Vigie" actions={<ButtonLink render={<Go to="/alerts/triggers/connect" />}>Add an agent</ButtonLink>}>{!started ? <CardToCome n={n} mark={MARK} side={40} state={64} /> : started.length ? <Card>{started.map(startedRow)}</Card> : <Empty>Vigie starts no agent</Empty>}</Block>;
}

/** What this person's own agents want to change, and may not without a yes. */
function Waiting({ projects }: { projects: readonly Project[] }) {
  const { data } = useFn(approvalsWaitingFn, undefined as never, { refetchInterval: 5_000 });
  const { n } = usePlan("agents that ask", data && { n: data.length }, { n: 0 });
  if (!n) return null;
  const columns: Column<Approval>[] = [
    { head: "Wants to", width: "minmax(0, 2fr)", slim: "minmax(0, 1fr)", cell: (one) => <Face name={nameOf({ client: { id: "", ...one.agent } })} under={wishOf(one)} asks />, waits: <Face name={undefined} under={<Hole w={168} />} asks /> },
    { head: "Where", width: "minmax(0, 1fr)", mid: false, cell: ({ place }) => labelOf(projects, place.project, place.environment) },
    { head: "Left", width: "96px", slim: false, cell: ({ expires }) => `${left(expires)} left` },
    { head: "Answer", isBare: true, width: "76px", align: "end", cell: ({ id }) => <ButtonLink render={<Go to={`/approvals/${id}`} />}>Answer</ButtonLink>, waits: <Hole w="100%" as="control" /> },
  ];
  return <Block kind="message" title="Waiting for an answer" meta={data ? n : <Hole w={8} />}><Rows label="Waiting for an answer" bare size="face" columns={columns} rows={data} rowId={({ id }) => id} asks={() => true} open={({ id }) => <Go to={`/approvals/${id}`} />} /></Block>;
}

const labelOf = (projects: readonly Project[], project: string, environment: string) => projects.find(({ id }) => id === project)?.environments.find(({ key }) => key === environment)?.label ?? environment;

/** "prod, staging", or the projects when there are several to choose from. */
function whereOf({ projects, environments }: AgentRow, known: readonly Project[]) {
  const on = known.filter(({ id }) => projects.includes(id));
  const names = environments ? [...new Set(environments.map((key) => on.map(({ id }) => labelOf(known, id, key))[0] ?? key))] : known.length === 1 ? on.flatMap((project) => project.environments.map(({ label }) => label)) : [];
  return [...(known.length > 1 ? on.map(({ name }) => name) : []), ...names].join(", ");
}
