import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/** A person connects a coding assistant, works with it, and disconnects it. The assistant only knows Vigie's address. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_agents_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-agents-"));
const env = { ...process.env, VIGIE_MODE: "server", VIGIE_UPTIME: "off", VIGIE_AGENTS_REGISTER: "true", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(freePort()), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: dataDir };
let server: ReturnType<typeof Bun.spawn>;
let cookie = "";
let program: { client_id: string };

beforeAll(async () => {
  if (!CH) return;
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);
  const code = readFileSync(join(dataDir, "setup-code"), "utf8").trim();
  cookie = cookiesOf(await post("/api/auth/sign-up/email", { name: "Ada", email: "ada@northwind.example", password: "a-long-password" }, { "x-vigie-setup-code": code }));
  program = (await (await post("/api/auth/oauth2/register", { client_name: "Assistant", redirect_uris: ["http://127.0.0.1/callback"], token_endpoint_auth_method: "none", application_type: "native" })).json()) as typeof program;
}, 60_000);
afterAll(async () => {
  if (CH) {
    server.kill();
    await server.exited;
    await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  }
  rmSync(dataDir, { recursive: true, force: true });
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) });

/** Runs beside the server, on the same files. */
async function beside<T>(code: string): Promise<T> {
  const child = Bun.spawn(["bun", "-e", `const answer = await (async () => { ${code} })(); console.log(JSON.stringify(answer ?? null)); process.exit(0);`], { env, stdout: "pipe", stderr: "pipe" });
  const [answer, trouble] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (!answer.trim()) throw new Error(trouble);
  return JSON.parse(answer.trim().split("\n").at(-1)!) as T;
}
/** What Ada does on the pages about agents. They are not drawn yet, so the built app does not carry their functions. */
const ada = <T>(does: string) =>
  beside<T>(`
    const { actorOf } = await import("./server/auth.ts");
    const agents = await import("./server/api/agents.ts");
    const approvals = await import("./server/state/approvals.ts");
    const headers = new Headers({ cookie: ${JSON.stringify(cookie)} });
    const actor = await actorOf(new Request("${base}", { headers }));
    return ${does};`);
const requestOn = (page: URL) => `{ query: ${JSON.stringify(page.search.slice(1))}, headers }`;

const REDIRECT = "http://127.0.0.1:7777/callback";
const verifier = "v".repeat(64);
async function authorize(headers: Record<string, string> = { cookie }, scope = "telemetry:read issues:write offline_access") {
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: program.client_id, redirect_uri: REDIRECT, scope, state: "abc", code_challenge: challenge, code_challenge_method: "S256", resource: `${base}/mcp` });
  const response = await fetch(`${base}/api/auth/oauth2/authorize?${query}`, { redirect: "manual", headers });
  // The page reads the request after the #, where nothing on the way changes it.
  return new URL(response.headers.get("location")!.replace("#?", "?"), base);
}
type Tokens = { access_token: string; refresh_token: string; scope: string; error?: string };
const tokens = async (body: Record<string, string>) => (await (await fetch(`${base}/api/auth/oauth2/token`, { method: "POST", body: new URLSearchParams({ client_id: program.client_id, resource: `${base}/mcp`, ...body }) })).json()) as Tokens;
const callMcp = (token: string, method = "tools/list") => post("/mcp", { jsonrpc: "2.0", id: 1, method }, { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" });
const reads = { projects: ["default"], environments: null, rights: ["telemetry:read"], days: 30 };
async function connect(choice: Partial<typeof reads> = {}, scope?: string) {
  const page = await authorize({ cookie }, scope);
  const { url } = await ada<{ url: string }>(`agents.connectAgent(${requestOn(page)}, ${JSON.stringify({ ...reads, ...choice })}, actor)`);
  const back = new URL(url);
  expect(back.origin + back.pathname).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("abc");
  return tokens({ grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: REDIRECT, code_verifier: verifier });
}

test.skipIf(!CH)("an agent that knows only the address finds how to sign in", async () => {
  const closed = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(closed.status).toBe(401);
  const description = closed.headers.get("www-authenticate")!.match(/resource_metadata="([^"]+)"/)![1]!;
  const resource = (await (await fetch(description)).json()) as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
  expect(resource).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [`${base}/api/auth`], scopes_supported: ["telemetry:read"] });
  const issuer = new URL(resource.authorization_servers[0]!);
  const how = await (await fetch(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`)).json();
  expect(how).toMatchObject({ issuer: issuer.href, authorization_endpoint: `${base}/api/auth/oauth2/authorize`, code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true });
  expect((await fetch(`${base}/.well-known/something-else`)).status).toBe(404);
}, 30_000);

test.skipIf(!CH)("someone who is not signed in does that first, and goes on from there", async () => {
  const login = await authorize({});
  expect(login.pathname).toBe("/login");
  const on = await fetch(`${base}/api/auth/oauth2/authorize${login.search}`, { redirect: "manual", headers: { cookie } });
  expect(new URL(on.headers.get("location")!, base).pathname).toBe("/connect");
}, 30_000);

test.skipIf(!CH)("the person sees who asks, for what, and what they may give", async () => {
  const page = await authorize();
  expect(page.pathname).toBe("/connect");
  expect(await ada<unknown>(`agents.connectionRequest(${requestOn(page)}, actor)`)).toMatchObject({
    client: { id: program.client_id, name: "Assistant", host: null },
    returnsTo: { host: "127.0.0.1:7777", isThisComputer: true },
    asks: ["telemetry:read", "issues:write"],
    offer: { days: 90, projects: [{ id: "default", environments: [{ key: "PRD" }, { key: "STG" }] }] },
  });
  const { url } = await ada<{ url: string }>(`agents.refuseAgent(${requestOn(page)}, actor)`);
  expect(new URL(url).searchParams.get("error")).toBe("access_denied");
  page.searchParams.set("scope", "tasks:act");
  await expect(ada(`agents.connectionRequest(${requestOn(page)}, actor)`)).rejects.toThrow("Start again from the agent");
}, 30_000);

test.skipIf(!CH)("a connected agent reads, on this address only, until it is disconnected", async () => {
  const { access_token, refresh_token, scope } = await connect();
  expect(scope.split(" ").sort()).toEqual(["offline_access", "telemetry:read"]);
  const listed = (await (await callMcp(access_token)).json()) as { result: { tools: { name: string }[] } };
  expect(listed.result.tools.map(({ name }) => name)).toEqual(["now", "find", "open", "compare", "query", "describe", "search_tools", "run_tool"]);
  expect((await fetch(`${base}/api/audit`, { headers: { authorization: `Bearer ${access_token}` } })).status).toBe(401);

  const renewed = await tokens({ grant_type: "refresh_token", refresh_token });
  expect((await callMcp(renewed.access_token)).status).toBe(200);

  const agent = (await ada<{ id: string }[]>("agents.connectedAgents(actor)"))[0]!;
  expect(agent).toMatchObject({ client: { name: "Assistant" }, person: { name: "Ada" }, projects: ["default"], rights: ["telemetry:read"], lastUsed: expect.any(Number) });
  await ada(`agents.disconnectAgent("${agent.id}", actor)`);
  expect((await callMcp(renewed.access_token)).status).toBe(401);
  expect(await tokens({ grant_type: "refresh_token", refresh_token: renewed.refresh_token })).toMatchObject({ error: "invalid_grant" });
  expect(await ada<{ id: string }[]>("agents.connectedAgents(actor)")).toEqual([]);

  const log = await (await fetch(`${base}/api/audit?format=jsonl`, { headers: { cookie } })).text();
  for (const action of ["Connected an agent", "Disconnected an agent", "Refused to connect an agent"]) expect(log).toContain(action);
}, 30_000);

test.skipIf(!CH)("an agent that asks for what the refusal says, and no more, is not back to the person after five minutes", async () => {
  const refused = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  const { refresh_token } = await connect({}, refused.headers.get("www-authenticate")!.match(/scope="([^"]+)"/)![1]!);
  expect((await callMcp((await tokens({ grant_type: "refresh_token", refresh_token })).access_token)).status).toBe(200);
  await ada("agents.connectedAgents(actor).map(({ id }) => agents.disconnectAgent(id, actor))");
}, 30_000);

test.skipIf(!CH)("a yes is given on Vigie's page and nowhere else, and is asked for every time", async () => {
  const page = await authorize();
  expect((await post("/api/auth/oauth2/consent", { accept: true, oauth_query: page.search.slice(1) }, { cookie })).status).toBe(404);
  await connect();
  expect((await authorize()).pathname).toBe("/connect");
}, 30_000);

const askToResolve = (connection: string) =>
  beside<{ is: string; id: string }>(`
    const { ask } = await import("./server/state/approvals.ts");
    const { accessOfAgent } = await import("./server/access/agents.ts");
    const { authDb } = await import("./server/state/auth-db.ts");
    const agent = accessOfAgent(authDb, "${connection}", "${program.client_id}");
    const place = { project: "default", environment: "PRD" };
    const change = { says: "Resolve one issue", items: ["Card declined"] };
    return ask({ ...agent, through: "mcp" }, { tool: "resolve_issue", arguments: { fingerprint: "f1" }, permission: "issues:write", place, change });`);

test.skipIf(!CH)("what an agent asks for waits for its person's yes, and works once", async () => {
  // A new server lets agents read only. Its owner allows more, for the organisation and for the project.
  const accounts = new Database(join(dataDir, "auth.db"));
  accounts.exec("PRAGMA busy_timeout = 5000; UPDATE org SET policy = json_set(policy, '$.agents', 'write'); UPDATE project SET agents = 'write'");
  accounts.close();
  await connect({ rights: ["telemetry:read", "issues:write"] });
  const agent = (await ada<{ id: string; rights: string[] }[]>("agents.connectedAgents(actor)")).find(({ rights }) => rights.includes("issues:write"))!;
  const { is, id } = await askToResolve(agent.id);
  expect(is).toBe("waiting");
  expect(await ada<unknown>("approvals.approvalsWaiting(actor)")).toMatchObject([{ id, agent: { name: "Assistant" }, change: { says: "Resolve one issue", items: ["Card declined"] }, status: "waiting" }]);
  await ada(`approvals.decide({ id: "${id}", yes: true }, actor)`);
  expect(await ada<unknown>(`approvals.approval("${id}", actor)`)).toMatchObject({ status: "approved", arguments: { fingerprint: "f1" } });
  expect((await askToResolve(agent.id)).is).toBe("approved");
  expect((await askToResolve(agent.id)).is).toBe("waiting");
  await ada(`agents.disconnectAgent("${agent.id}", actor)`);
  expect(await ada<unknown[]>("approvals.approvalsWaiting(actor)")).toEqual([]);
}, 30_000);
