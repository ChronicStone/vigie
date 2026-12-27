import { isAPIError } from "better-auth/api";
import { type Agent, agentsOf, type Choice, type Client, COMMAND_LINE_RIGHTS, connect, disconnect, offerTo } from "../access/agents.ts";
import { auth } from "../auth.ts";
import { agentsSignIn, whileAgreeing } from "../auth/oauth.ts";
import { dropApprovals } from "../state/approvals.ts";
import { audit, changed } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { HttpError, route, type Actor } from "./http.ts";

/** What the page `/connect` was opened with: its own address after the `?`, signed by Vigie so nobody can alter it. */
type Asked = { query: string; headers: Headers };

const hostOf = (address: string | null | undefined) => (address && URL.canParse(address) ? new URL(address).host : null);

async function readRequest({ query, headers }: Asked) {
  const params = new URLSearchParams(query);
  const id = params.get("client_id") ?? "";
  try {
    const { client_name } = await auth.api.getOAuthClientPublicPrelogin({ body: { client_id: id, oauth_query: query }, headers });
    const client: Client = { id, name: client_name ?? null, host: hostOf(id) };
    return { client, scopes: (params.get("scope") ?? "").split(" "), returnsTo: params.get("redirect_uri") ?? "" };
  } catch (error) {
    if (isAPIError(error)) throw new HttpError(400, "This request to connect is too old, or was changed. Start again from the agent.");
    throw error;
  }
}

/** What the person decides on: who asks, where they are sent back, what it asked for, and what they may give. */
export async function connectionRequest(asked: Asked, { access }: Actor) {
  const { client, scopes, returnsTo } = await readRequest(asked);
  const { hostname, host, protocol } = new URL(returnsTo);
  return {
    client,
    /** Any program on this computer can wait there, whatever its name says. */
    returnsTo: { host: host || protocol, isThisComputer: ["localhost", "127.0.0.1", "[::1]"].includes(hostname) },
    asks: COMMAND_LINE_RIGHTS.filter((right) => scopes.includes(right)),
    offer: offerTo(authDb, access, client.id),
  };
}

/** Tells the program yes or no, and gives the address that takes the person back to it. */
async function answer({ query, headers }: Asked, given: { accept: false } | { accept: true; scope: string }) {
  const { url } = await auth.api.oauth2Consent({ body: { ...given, oauth_query: query }, headers });
  return { url };
}

export async function connectAgent(asked: Asked, choice: Choice, actor: Actor) {
  const { client, scopes } = await readRequest(asked);
  const id = connect(authDb, actor, client, choice);
  try {
    // The program hears about the rights it asked for and got. Those it did not ask for work all the same.
    const scope = scopes.filter((asks) => asks === "offline_access" || (choice.rights as readonly string[]).includes(asks)).join(" ");
    const back = await whileAgreeing(id, () => answer(asked, { accept: true, scope }));
    audit(actor, "Connected an agent", {
      target: { type: "agent", id, name: client.name ?? client.id },
      changes: changed({}, { projects: choice.projects, environments: choice.environments ?? undefined, rights: choice.rights, days: choice.days }),
    });
    return back;
  } catch (error) {
    disconnect(authDb, actor, id);
    throw error;
  }
}

export async function refuseAgent(asked: Asked, actor: Actor) {
  const { client } = await readRequest(asked);
  audit(actor, "Refused to connect an agent", { target: { type: "agent", name: client.name ?? client.id } });
  return answer(asked, { accept: false });
}

export const connectedAgents = (actor: Actor): Agent[] => agentsOf(authDb, actor);

/** Its next call is refused, and what it was waiting for is dropped. */
export function disconnectAgent(id: string, actor: Actor) {
  const { client, person } = disconnect(authDb, actor, id);
  dropApprovals(id);
  audit(actor, "Disconnected an agent", { target: { type: "agent", id, name: client.name ?? client.id }, changes: { person: { before: person.name, after: null } } });
  return { ok: true };
}

/** `vigie logout`: a program ends its own connection. */
route("POST", "/api/disconnect", "telemetry:read", ({ actor }) => disconnectAgent(actor.id, actor));

const DAYS_KEPT = 7;
/** An agent renews its token every few minutes and leaves the old one behind. They are kept a while, to notice one that is used twice. */
export async function forgetOldTokens(now = Date.now()) {
  if (!agentsSignIn) return;
  const { adapter } = await auth.$context;
  for (const field of ["expiresAt", "revoked"]) await adapter.deleteMany({ model: "oauthRefreshToken", where: [{ field, operator: "lt", value: new Date(now - DAYS_KEPT * 86_400_000) }] });
}
