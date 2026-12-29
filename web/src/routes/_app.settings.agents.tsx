import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { AgentRow } from "@server/api/agents-page.ts";
import type { Approval } from "@server/state/approvals.ts";
import { approvalsWaitingFn } from "../fns/approvals.ts";
import { agentsPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, LifeCells, NothingYet, Parts, Sheet, type ThingProps, Things, usePlan, Week } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { Go } from "../lib/go.tsx";
import { labelIn, type Project } from "../settings/access.ts";
import { AgentDialog, ConnectAgent, mayOf, nameOf, whyOf, wishOf } from "../settings/agent-dialog.tsx";
import { failsNow, sum, type Started, useStarted } from "../settings/started.tsx";
import { counted, isSoon, left } from "../settings/words.ts";
import { BarNew } from "../shell/bar.tsx";
import { startsOn } from "../triggers/words.ts";

const search = z.object({
  /** The agent that is open. */
  agent: z.string().optional().catch(undefined),
  /** Comes to connect one. */
  connect: z.boolean().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/settings/agents")({ validateSearch: search, component: AgentsPage });

type Agents = Awaited<ReturnType<typeof agentsPageFn>>;

function AgentsPage() {
  const asked = useFn(agentsPageFn, undefined);
  const page = (data?: Agents) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const LANES = [170, 130, 106, 82, 134];
function Page({ data }: { data: Agents | undefined }) {
  const { at: { agent: at, connect }, step } = useAddress(Route);
  const { agents, projects = [] } = data ?? {};
  const { canConnect, some } = usePlan("agents", data && { canConnect: data.canConnect, some: data.agents.length > 0 }, { canConnect: true, some: true });
  const now = useNow();
  const here = agents?.find(({ id }) => id === at);
  const why = data?.server === "off" || data?.rules?.agents === "off" || !data?.rules ? "Agents may do nothing here" : "Agents sign in over HTTPS only";
  const add = () => step({ connect: true });
  const thing = (agent: AgentRow): ThingProps => {
    const { id, person, connected, expires } = agent;
    const where = whereOf(agent, projects);
    const [soon, spent] = [isSoon(expires, now), (now - connected) / (expires - connected)];
    const [tone, ends] = [soon ? "soon" as const : undefined, <span key="ends" data-soon={soon || undefined}>{`${left(expires, now)} left`}</span>];
    return {
      icon: "agent", name: nameOf(agent), under: `For ${person.name}`, open: () => step({ agent: id }),
      lanes: [["May", <b key="may">{mayOf(agent)}</b>], ["Where", <span key="where" title={where.all}>{where.says}</span>], ["Life", <LifeCells key="life" spent={spent} tone={tone} of={12} />], ["Ends", ends]],
      phone: { end: <>{ends}<LifeCells spent={spent} tone={tone} of={12} /></> },
    };
  };
  const connected = (
    <Block kind="agent" title="Connected" meta={agents?.length || undefined}>
      {some ? <Things label="Connected agents" rows={agents} rowId={({ id }) => id} lanes={LANES} icon="agent" thing={thing} /> : <NothingYet icon="agent" action={canConnect && <Button kind="primary" onClick={add}>Connect an agent</Button>}>{canConnect ? "No agent is connected" : why}</NothingYet>}
    </Block>
  );
  return (
    <>
      {canConnect && some && <BarNew whole kind="secondary" onPress={add}>Connect an agent</BarNew>}
      <Waiting projects={projects} />
      <StartedBeside>{connected}</StartedBeside>
      {here && <AgentDialog agent={here} where={whereOf(here, projects).all} onClose={() => step({ agent: undefined })} />}
      {data && connect && data.canConnect && <ConnectAgent url={data.url} onClose={() => step({ connect: undefined })} />}
    </>
  );
}

/** Beside those that are connected, those that Vigie starts by itself. When it does is in Triggers. */
function StartedBeside({ children }: { children: React.ReactNode }) {
  const { isMine, started } = useStarted();
  const { n, isHere } = usePlan("agents that Vigie starts, beside", started && { n: started.length, isHere: isMine === true }, { n: 1, isHere: true });
  if (!isHere) return <Sheet>{children}</Sheet>;
  const add = <ButtonLink render={<Go to="/alerts/triggers/connect" />}>Add an agent</ButtonLink>;
  const thing = ({ id, name, trouble, starts, days, ...one }: Started): ThingProps => ({
    icon: "agent", name, under: trouble ?? startsOn(starts), tone: failsNow({ trouble, ...one }) ? "wrong" : trouble ? "soon" : undefined,
    end: n > 1 && counted(sum(days), "session"), open: <Go to="/alerts/triggers/connect" search={{ id }} />,
  });
  const days = started?.reduce((all, one) => all.map((had, day) => had + one.days[day]!), [0, 0, 0, 0, 0, 0, 0]);
  return (
    <Sheet beside>
      <Parts>{children}</Parts>
      <Parts>
        <Block kind="run" title="Started by Vigie" meta={started?.length || undefined} actions={n > 0 && add}>
          {n ? <><Things label="Agents that Vigie starts" rows={started} rowId={({ id }) => id} icon="agent" thing={thing} /><Week main value={days && sum(days)} says="sessions this week" days={days} /></> : <NothingYet icon="agent" action={add}>Vigie starts no agent</NothingYet>}
        </Block>
      </Parts>
    </Sheet>
  );
}

/** What this person's own agents want to change, and may not without a yes. */
function Waiting({ projects }: { projects: readonly Project[] }) {
  const { data, isPending } = useFn(approvalsWaitingFn, undefined as never, { refetchInterval: 5_000 });
  const { n } = usePlan("agents that ask", data && { n: data.length }, { n: 0 });
  if (!n) return isPending ? <span data-wait="" hidden /> : null;
  const thing = (one: Approval): ThingProps => {
    const [agent, lasts, answer] = [nameOf({ client: { id: "", ...one.agent } }), `${left(one.expires)} left`, <ButtonLink key="answer" kind="primary" render={<Go to={`/approvals/${one.id}`} />}>Answer</ButtonLink>];
    return { icon: "agent", name: wishOf(one), under: whyOf(one) ?? agent, lanes: [["Agent", <b key="agent">{agent}</b>], ["Where", labelOf(projects, one.place.project, one.place.environment)], ["Left", lasts]], end: answer, phone: { under: `${agent}, ${lasts}`, end: answer } };
  };
  return (
    <Sheet>
      <Block kind="bell" title="Waiting for an answer" meta={data?.length}>
        <Things label="Waiting for an answer" rows={data} rowId={({ id }) => id} lanes={[687, 132, 73, 88]} main icon="agent" thing={thing} />
      </Block>
    </Sheet>
  );
}

const labelOf = (projects: readonly Project[], project: string, environment: string) => labelIn(projects.find(({ id }) => id === project), environment);

/** "Prod, Staging". Where there are several projects: the one it is in, or "2 projects". */
function whereOf({ projects, environments }: AgentRow, known: readonly Project[]) {
  const on = known.filter(({ id }) => projects.includes(id));
  const names = environments ? [...new Set(environments.map((key) => labelIn(on.find((project) => project.environments.some((one) => one.key === key)), key)))] : known.length === 1 ? on.flatMap((project) => project.environments.map(({ label }) => label)) : [];
  const all = [...(known.length > 1 ? on.map(({ name }) => name) : []), ...names].join(", ");
  return { all, says: on.length > 1 ? counted(on.length, "project") : known.length > 1 && on[0] ? on[0].name : all };
}
