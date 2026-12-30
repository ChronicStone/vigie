import { existsSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { invitationFor } from "./access/people.ts";
import { whileAsked } from "./access/asking.ts";
import { companiesOpen, signInRule } from "./api/company.ts";
import { withFirstEvents } from "./api/first-event.ts";
import { canSendMail } from "./lib/mail.ts";
import { isFromAnotherSite, isOurAddress } from "./lib/origin.ts";
import { projectsFor } from "./access/projects.ts";
import { config } from "./config.ts";
import { actorOf, ADDRESS_HEADER, answerAuth, hasOwner, waitingOn } from "./auth.ts";
import { SIGN_IN_HERE } from "./auth/oauth.ts";
import { handleMcp } from "./mcp.ts";
import { BodyRefused, fromSomeone, fromStranger } from "./ingest/body.ts";
import { handleIngest } from "./ingest/routes.ts";
import { pipelineHealth } from "./ingest/pipeline.ts";
import { pollLink, startLink } from "./state/links.ts";
import { addressOf, plain, proxiesNamed, visitorAt } from "./lib/address.ts";
import { secure, withNonce } from "./lib/headers.ts";
import { ping } from "./lib/clickhouse.ts";
import { authDb } from "./state/auth-db.ts";
import { signedIn } from "./api/caller.ts";
import { dispatch } from "./api/http.ts";
export { globalSearch } from "./search.ts";
import "./api/logs.ts";
import "./api/reliability.ts";
import { heardWith } from "./api/heard.ts";
import "./api/audit.ts";
import "./api/catalog.ts";
import "./api/markers.ts";
import "./api/snapshots.ts";
import "./api/source-maps.ts";
import "./api/github.ts";
import "./definitions/apply.ts";
import "./ai.ts";

let startHandler: { fetch: (request: Request) => Response | Promise<Response> } | null = null;
async function start() {
  if (!startHandler) startHandler = (await import(config.startEntry)).default;
  return startHandler!;
}

const SERVER_FUNCTION = /^\/_serverFn\/[0-9a-f]{64}$/;
async function serveStatic(pathname: string, request: Request) {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const path = join(config.webDir, safe);
  // The built app has no hidden file. One that ended up in its folder, such as an .env, stays there.
  if (!path.startsWith(`${config.webDir}${sep}`)) return new Response("Not found", { status: 404 });
  if (safe.split("/").some((part) => part.startsWith("."))) return new Response("Not found", { status: 404 });
  const isAsset = safe.startsWith("/assets/");
  // The build names its functions. Any other name is a guess, and each would leave a page of stack in the log.
  if (safe.startsWith("/_serverFn") && !SERVER_FUNCTION.test(safe)) return new Response("Not found", { status: 404 });
  if (safe.startsWith("/_serverFn")) return (await start()).fetch(request);
  if (!existsSync(path) || statSync(path).isDirectory()) {
    if (isAsset) return new Response("Not found", { status: 404 });
    const shell = join(config.webDir, "_shell.html");
    if (!existsSync(shell)) return new Response("The web app is not built. Run: bun run build", { status: 503 });
    return withNonce(new Response(Bun.file(shell), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } }));
  }
  const cache = isAsset ? "public, max-age=31536000, immutable" : "no-cache";
  const accepts = request.headers.get("accept-encoding") ?? "";
  const file = Bun.file(path);
  // The build writes a small copy beside each file, and a proxy must not give it to a browser that did not ask for it.
  const gz = Bun.file(`${path}.gz`);
  if (!(await gz.exists())) return new Response(file, { headers: { "cache-control": cache } });
  if (/\bgzip\b(?!;q=0(\.0*)?(,|$))/.test(accepts)) return new Response(gz, { headers: { "content-type": file.type, "content-encoding": "gzip", "cache-control": cache, vary: "accept-encoding" } });
  return new Response(file, { headers: { "cache-control": cache, vary: "accept-encoding" } });
}

const isOurProxy = proxiesNamed(config.trustedProxies);
const STARTED = Date.now();
/** The proxy may start after Vigie, and nobody has its name until then. */
const isEarly = () => isOurProxy.names.length > 0 && Date.now() - STARTED < 60_000;
async function followProxies() {
  await isOurProxy.look();
  setTimeout(followProxies, isEarly() ? 1000 : 10_000).unref();
}
if (isOurProxy.names.length) void followProxies();
let hasSaid = false;
/** Everyone then has the address of the proxy, and one limit of tries to sign in. */
function sayUnknown(proxy: string) {
  if (hasSaid || isEarly() || config.mode !== "server") return;
  hasSaid = true;
  console.warn(`${proxy} passes requests on for others, and VIGIE_TRUSTED_PROXIES does not name it. If it is your proxy, name it there: until then everyone who signs in has one address, and one limit of tries.`);
}

const callerOf = (request: Request, peer?: string) => {
  const passedOn = request.headers.get("x-forwarded-for");
  const isBehind = Boolean(passedOn && peer && !isOurProxy(plain(peer)));
  if (isBehind) sayUnknown(plain(peer!));
  return { ip: addressOf(peer, passedOn, isOurProxy), isBehind };
};

/** The port that only receives telemetry. */
export const handleSent = (request: Request, peer?: string): Promise<Response> =>
  whileAsked({ id: crypto.randomUUID(), ...callerOf(request, peer), userAgent: request.headers.get("user-agent") }, async () =>
    secure((await handleIngest(request).catch(failed)) ?? notSent(new URL(request.url).pathname)),
  );
/** A relay that points here sends all it has, and only a release or the definitions would fail, with nothing to say why. */
const notSent = (pathname: string) =>
  pathname === "/health" ? new Response("ok") : pathname.startsWith("/api/") ? Response.json({ error: "This port only takes what your apps send. Releases, source maps and definitions go to the address where you open Vigie." }, { status: 404 }) : new Response("Not found", { status: 404 });

/** `peer` is who opened the connection: the visitor, or a proxy in front of us. */
export function handleApp(request: Request, peer?: string): Promise<Response> {
  const { ip, isBehind } = callerOf(request, peer);
  // Only a read stops when the page leaves. A change goes on to its end.
  const left = request.method === "GET" ? request.signal : undefined;
  return whileAsked({ id: crypto.randomUUID(), ip, isBehind, userAgent: request.headers.get("user-agent"), left }, async () => secure(await answer(request, ip).catch(failed)));
}

/** What went wrong goes to the server's own output, never to the visitor. */
function failed(error: unknown) {
  console.error(error);
  return Response.json({ error: "Something failed on the server." }, { status: 500 });
}

async function answer(request: Request, ip: string | null): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === "/health") {
    const clickhouse = await ping();
    // Anyone can open this page. What the store said of an error is for those who signed in, and in the log.
    const { lastError: _, ...ingest } = pipelineHealth();
    return Response.json({ ok: clickhouse, clickhouse, ingest, mode: config.mode }, { status: clickhouse ? 200 : 503 });
  }
  if (!isOurAddress(request)) return Response.json({ error: "Open Vigie at its own address, or set VIGIE_PUBLIC_URL to this one." }, { status: 421 });
  if (pathname === "/mcp") {
    const response = await handleMcp(request);
    if (response.status === 401) response.headers.set("www-authenticate", SIGN_IN_HERE);
    return response;
  }
  // Apps can send here too, so no second port has to be open.
  const sent = await handleIngest(request);
  if (sent) return sent;
  try {
    // Whatever comes next reads all of a body, however long. Here is where everybody can still be anybody.
    return await answerPage(isForAnyone(pathname) || !(await isKnown(request)) ? await fromStranger(request) : await fromSomeone(request), url, ip);
  } catch (error) {
    if (error instanceof BodyRefused) return Response.json({ error: error.message }, { status: error.status, headers: error.status === 429 ? { "retry-after": "2" } : {} });
    throw error;
  }
}

const isForAnyone = (pathname: string) => pathname.startsWith("/api/auth/") || pathname === "/api/link";
/** Asked only of what brings a body. */
const isKnown = async (request: Request) => !request.body || (await actorOf(request)) !== null;

async function answerPage(request: Request, url: URL, ip: string | null): Promise<Response> {
  const { pathname } = url;
  // Under /.well-known/, agents read how to sign in.
  if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
    const known = new Request(request);
    if (ip) known.headers.set(ADDRESS_HEADER, ip);
    else known.headers.delete(ADDRESS_HEADER);
    return answerAuth(known);
  }
  if (pathname === "/api/invite") {
    const invite = invitationFor(authDb, url.searchParams.get("token") ?? "");
    return invite ? Response.json({ email: invite.email, by: invite.by, to: invite.to }) : Response.json({ message: "This invitation has expired or was already used." }, { status: 404 });
  }
  // The installer in an app asks to be linked, then polls. Both run before sign-in by design: the code is only good once someone signed in allows it.
  if (pathname === "/api/link" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as { service?: unknown; pages?: unknown; server?: unknown } | null;
    const isName = (name: unknown) => typeof name === "string";
    try {
      const link = startLink({ from: visitorAt(ip), service: isName(body?.service) ? body.service : "app", pages: Array.isArray(body?.pages) ? body.pages.filter(isName) : [], server: body?.server !== false });
      return Response.json({ ...link, url: `${config.publicUrl.replace(/\/$/, "")}/link?code=${link.code}` });
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: 429 });
    }
  }
  if (pathname.startsWith("/api/link/") && pathname.endsWith("/heard") && request.method === "GET") {
    const heard = await heardWith(pathname.slice("/api/link/".length, -"/heard".length), url.searchParams.get("service") ?? "");
    return Response.json(heard ?? { error: "This installer was given no key, or a while ago." }, { status: heard ? 200 : 404 });
  }
  if (pathname.startsWith("/api/link/") && request.method === "GET") return Response.json(pollLink(pathname.slice("/api/link/".length)));
  if (pathname === "/api/session") {
    const actor = await actorOf(request, { allowLate: true });
    const open = signedIn(actor);
    return Response.json({ actor: actor && { id: actor.id, name: actor.name, through: actor.through }, twoFactorBy: actor?.twoFactorBy ?? null, companies: companiesOpen(), signIn: signInRule(), mail: canSendMail(), ask: open && waitingOn(open), mode: config.mode, projects: open ? await withFirstEvents(projectsFor(authDb, open.access)) : [], needsSetup: config.mode === "server" && !hasOwner(), oidc: Boolean(config.auth.oidcIssuer), oidcName: config.auth.oidcName, appName: config.appName, allowSignup: config.auth.allowSignup });
  }
  // Cookies travel on cross-site requests, and local mode needs none, so what changes something must come from our own pages.
  if (request.method !== "GET" && isFromAnotherSite(request)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  if (pathname.startsWith("/api/")) {
    const actor = await actorOf(request, { allowLate: true });
    if (!actor) return Response.json({ error: "Sign in first." }, { status: 401 });
    return dispatch(request, url, actor);
  }
  return serveStatic(pathname, request);
}
