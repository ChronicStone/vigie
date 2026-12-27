import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { agentRequest } from "@web/access/arrived.ts";
import css from "@web/access/connect.module.css";
import { Ashore } from "@web/access/ashore.tsx";
import { Door } from "@web/access/door.tsx";
import { RightList } from "@web/access/right-list.tsx";
import { type Permission } from "@web/access/rights.ts";
import { beforeQuery } from "@web/access/sign-in.ts";
import { connectAgentFn, connectionRequestFn, refuseAgentFn } from "@web/fns/agents.ts";
import { Avatar, Block, Button, ButtonLink, Checkbox, Hole, Ident, ObjectHeader, Pad, Pairs, Segmented, Tag, usePlan } from "@web/kit/index.ts";
import { errorStatus, errorText } from "@web/lib/api.ts";

/** Where an agent sends the person it works for, so they say what it may do. */
export const Route = createFileRoute("/connect")({ component: ConnectPage });

type Request = Awaited<ReturnType<typeof connectionRequestFn>>;
type Right = Request["asks"][number];

function ConnectPage() {
  const query = agentRequest();
  const me = useQuery(beforeQuery);
  const request = useQuery({ queryKey: ["agent-request", query], queryFn: () => connectionRequestFn({ data: { query } }), retry: false, staleTime: Infinity });
  const signedOut = errorStatus(request.error) === 401;
  useEffect(() => { document.title = "Connect an agent · Vigie"; }, []);
  useEffect(() => { if (signedOut) location.replace(`/login#?${query}`); }, [signedOut, query]);
  const name = me.data?.actor?.name;
  if (!new URLSearchParams(query).get("client_id")) return <Ashore title="No agent to connect" note="The agent opens this page itself" footer={<ButtonLink kind="quiet" render={<a href="/" />}>Open Vigie</ButtonLink>} />;
  if (request.error && !signedOut) return errorStatus(request.error) < 500 ? <Ashore title="No agent to connect" note={errorText(request.error)} footer={<ButtonLink kind="quiet" render={<a href="/" />}>Open Vigie</ButtonLink>} /> : <Ashore title="Vigie does not answer" footer={<Button icon="retry" working={request.isFetching} onClick={() => void request.refetch()}>Try again</Button>} />;
  return (
    <Door who={name && <><Avatar name={name} />{name}</>}>
      <main className={css.sheet}>
        <Choices request={request.data} query={query} me={name ?? ""} />
      </main>
    </Door>
  );
}

const DAYS = [7, 30, 90];
const spans = (most: number) => { const known = DAYS.filter((days) => days <= most); return known.length ? known : [most]; };

/** What every agent may do. */
const ALWAYS: Right[] = ["telemetry:read"];
/** How many lines each part had, for the next wait. */
const FIRST = { projects: 1, environments: 2, reads: 5, changes: 0 };
const NOBODY: Pick<Request["client"], "name" | "host"> = { name: null, host: null };
const NOTHING: Request["offer"] = { projects: [], days: 90 };

/** Without its request it waits. */
function Choices({ request, query, me }: { request?: Request; query: string; me: string }) {
  const { client = NOBODY, returnsTo, asks = [], offer = NOTHING } = request ?? {};
  const known = new Map(offer.projects.flatMap(({ environments }) => environments.map(({ key, label }) => [key, label] as const)));
  // The only one there is needs no choice.
  const [projects = offer.projects.length === 1 ? [offer.projects[0]!.id] : [], setProjects] = useState<string[]>();
  // It reads where this person does, until they take a place away.
  const [environments = [...known.keys()], setEnvironments] = useState<string[]>();
  const [rights, setRights] = useState<Permission[]>(["telemetry:read"]);
  const days = spans(offer.days);
  const [lasts = days.includes(30) ? 30 : days.at(-1)!, setLasts] = useState<number>();
  const [checked, setChecked] = useState(false);

  // What at least one of the chosen projects allows. Before one is chosen, what any of them does.
  const from = projects.length ? offer.projects.filter(({ id }) => projects.includes(id)) : offer.projects;
  const offered = [...new Set(from.flatMap((project) => project.rights))] as Right[];
  const changes = offered.filter((right) => /:(write|act|manage)$/.test(right));
  const reads = offered.filter((right) => !changes.includes(right));
  const given = rights.filter((right): right is Right => (offered as Permission[]).includes(right));

  const plan = usePlan("an agent that asks", request && { projects: offer.projects.length, environments: known.size, reads: reads.length, changes: changes.length }, FIRST);

  const leave = ({ url }: { url: string }) => location.assign(url);
  const connect = useMutation({ mutationFn: () => connectAgentFn({ data: { query, projects, environments: environments.length === known.size ? null : environments, rights: given, days: lasts } }), onSuccess: leave });
  const refuse = useMutation({ mutationFn: () => refuseAgentFn({ data: { query } }), onSuccess: leave });
  const missing = !projects.length ? "Choose a project" : !environments.length ? "Choose an environment" : null;
  const failure = connect.error ?? refuse.error;
  const flip = (list: string[], one: string, on: boolean) => (on ? [...list, one] : list.filter((other) => other !== one));
  const name = client.name ?? client.host ?? "An agent";
  return (
    <>
      <ObjectHeader
        kind="agent"
        name={request ? name : undefined}
        tag={client.host && client.host !== name && <Tag tone="quiet">{client.host}</Tag>}
        actions={!request ? <><Hole w={72} as="control" /><Hole w={76} as="control" /></> : <><Button working={refuse.isPending || refuse.isSuccess} onClick={() => refuse.mutate()}>Refuse</Button>{offer.projects.length > 0 && <Button kind="primary" working={connect.isPending || connect.isSuccess} onClick={() => { setChecked(true); if (!missing) connect.mutate(); }}>Connect</Button>}</>}
      >
        wants to connect
      </ObjectHeader>
      {failure && <p className={css.wrong} role="alert">{errorText(failure)}</p>}
      {request && offer.projects.length === 0 ? <Block kind="lock" title="Agents may not connect here"><Pad><p>This Vigie allows no agent on your projects</p></Pad></Block> : (
        <div className={css.columns}>
          <div>
            <Block kind="service" title="Where">
              <p className={css.band}>Projects</p>
              {!request && <LinesToCome n={plan.projects} />}
              {offer.projects.map((project) => <div key={project.id} className={css.right} data-on={projects.includes(project.id) || undefined}><Checkbox on={projects.includes(project.id)} onChange={(on) => setProjects(flip(projects, project.id, on))}>{project.name}</Checkbox></div>)}
              <p className={css.band}>Environments</p>
              {!request && <LinesToCome n={plan.environments} />}
              {[...known].map(([key, label]) => <div key={key} className={css.right} data-on={environments.includes(key) || undefined}><Checkbox on={environments.includes(key)} onChange={(on) => setEnvironments(flip(environments, key, on))}>{label}</Checkbox></div>)}
              {checked && missing && <p className={css.wrong} role="alert">{missing}</p>}
            </Block>
            <Block kind="clock" title="For"><Pad><Segmented label="For how long" options={days.map((count) => ({ value: String(count), label: `${count} days` }))} value={String(lasts)} onChange={(value) => setLasts(Number(value))} /></Pad></Block>
            <Block kind="file" title="Request">{returnsTo ? <Pairs rows={[["Name", client.name ? "given by the program" : "none given"], ["Goes back to", <>{returnsTo.isThisComputer && "this computer, "}<Ident>{returnsTo.host}</Ident></>], ["Acts as", me]]} /> : <Pairs waiting={["Name", "Goes back to", "Acts as"]} />}</Block>
          </div>
          <div>
            <Block kind="lock" title="May do" meta={request ? `${given.length} of ${offered.length}` : undefined}>
              <RightList rights={request ? reads : ALWAYS} held={request ? given : ALWAYS} fixed={ALWAYS} asked={asks} onChange={setRights} />
              {!request && <LinesToCome n={plan.reads - 1} />}
              {plan.changes > 0 && <><p className={css.band}>Changes, each one asked first</p>{!request && <LinesToCome n={plan.changes} />}<RightList rights={changes} held={given} asked={asks} onChange={setRights} /></>}
            </Block>
          </div>
        </div>
      )}
    </>
  );
}

const LinesToCome = ({ n }: { n: number }) => Array.from({ length: n }, (_, i) => <div key={i} className={css.right}><Checkbox on={false} disabled onChange={() => {}}><Hole w={88 + ((i * 67) % 140)} /></Checkbox></div>);
