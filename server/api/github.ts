import { timingSafeEqual } from "node:crypto";
import { can } from "../access/can.ts";
import { administer, allow, visit } from "../access/door.ts";
import { whoToAsk } from "../access/people.ts";
import { serverSecret } from "../auth/secret.ts";
import { config } from "../config.ts";
import { saysOf, SHUT_OUT } from "../github/watch.ts";
import { releaseAddress, verdictOf, worseText } from "../github/words.ts";
import { forgetTokens, GithubError, githubSite, madeApp, repositories } from "../lib/github.ts";
import { formPage } from "../lib/headers.ts";
import { configuredFor } from "../lib/source.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { changeProject, commentOn, disconnect, githubApp, githubOf, githubProjects, isAppLost, lastSaid, saveApp, saveRepository } from "../state/github.ts";
import { type Actor, HttpError, route } from "./http.ts";
import { projectHere } from "./place.ts";
import { allReleases, releasePage } from "./releases.ts";

/**
 * Connecting GitHub. A form takes the person to GitHub, which makes an App of their own and sends them back with a code
 * for its key. So Vigie has no App that everyone shares, and nobody copies a key by hand.
 */
const RIGHT = "project:manage";
/** Whose code a repository is concerns every project: someone who runs one of them would else reach the code of the others. */
const CONNECTS = "projects:create";
function mayConnect({ access }: Actor, project: string) {
  allow(access, RIGHT, { project });
  administer(access, CONNECTS);
}
const base = config.publicUrl.replace(/\/$/, "");
const SETTINGS = `${base}/settings/github`;
const HOUR = 3_600_000;

type State = { project: string; by: string; until: number };
const sealOf = (text: string) => new Bun.CryptoHasher("sha256", serverSecret()).update(`github|${text}`).digest("base64url");
function stateFor(state: State) {
  const text = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${text}.${sealOf(text)}`;
}
/** Only the person who left for GitHub comes back with it, and within the hour. */
function stateIn(text: string, by: Actor, now = Date.now()): State | null {
  const [said = "", seal = ""] = text.split(".");
  const [given, right] = [Buffer.from(seal), Buffer.from(sealOf(said))];
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const state = JSON.parse(Buffer.from(said, "base64url").toString()) as State;
  return state.by === by.id && state.until > now ? state : null;
}

const isSafeName = (name: string) => /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(name);
const installAddress = (app: { address: string }, state: string) => `${app.address}/installations/new?state=${encodeURIComponent(state)}`;

function manifest() {
  const place = new URL(base);
  // GitHub wants a name that nobody took, of 34 characters at most.
  const name = `Vigie ${place.hostname}`.slice(0, 27);
  return {
    name: `${name} ${Buffer.from(crypto.getRandomValues(new Uint8Array(3))).toString("hex")}`,
    url: base,
    description: "Says on a pull request what its release changed, and whether its fix holds.",
    redirect_url: `${base}/api/github/created`,
    setup_url: `${base}/api/github/installed`,
    setup_on_update: true,
    public: false,
    default_permissions: { checks: "write", pull_requests: "write", contents: "read" },
    default_events: [],
  };
}

const back = (problem?: string) => new Response(null, { status: 302, headers: { location: problem ? `${SETTINGS}?problem=${encodeURIComponent(problem)}` : SETTINGS } });

/** Leaves for GitHub: with an App already, only to choose its repositories. */
route("GET", "/api/github/new", RIGHT, ({ url, actor }) => {
  const project = visit(actor.access, RIGHT, projectHere());
  mayConnect(actor, project);
  const state = stateFor({ project, by: actor.id, until: Date.now() + HOUR });
  const app = githubApp();
  if (app) return new Response(null, { status: 302, headers: { location: installAddress(app, state) } });
  const organisation = url.searchParams.get("organisation")?.trim() ?? "";
  if (organisation && !isSafeName(organisation)) return back("This is not the name of an organisation on GitHub.");
  return formPage(`${githubSite()}${organisation ? `/organizations/${organisation}` : ""}/settings/apps/new?state=${encodeURIComponent(state)}`, { manifest: JSON.stringify(manifest()) }, "Going to GitHub");
});

/** GitHub made the App. Next, its owner says which repositories it may open. */
route("GET", "/api/github/created", "telemetry:read", async ({ url, actor }) => {
  const state = stateIn(url.searchParams.get("state") ?? "", actor);
  if (!state) return back("This link from GitHub has ended. Connect again.");
  mayConnect(actor, state.project);
  try {
    if (!githubApp()) {
      const made = await madeApp(url.searchParams.get("code") ?? "");
      const isInstead = isAppLost();
      saveApp({ app: made.id, name: made.name, address: made.html_url, key: made.pem }, actor.name);
      // The repositories were let into the App before this one. What was chosen for each stays, until they are let into this one.
      if (isInstead) for (const { project_id } of githubProjects()) changeProject(project_id, { installation: 0, problem: SHUT_OUT, problem_at: Date.now() });
      forgetTokens();
      audit(actor, "Made an App on GitHub", { target: { type: "github", id: made.id, name: made.name }, permission: RIGHT, at: { project: state.project } });
    }
  } catch (error) {
    return back(error instanceof GithubError && error.status === 404 ? "This link from GitHub has ended. Connect again." : saysOf(error));
  }
  return new Response(null, { status: 302, headers: { location: installAddress(githubApp()!, url.searchParams.get("state")!) } });
});

/** Back from choosing repositories. When there is only one, it is the one. */
route("GET", "/api/github/installed", "telemetry:read", async ({ url, actor }) => {
  const state = stateIn(url.searchParams.get("state") ?? "", actor);
  const before = state && githubOf(state.project);
  if (!state || before?.installation) return back();
  mayConnect(actor, state.project);
  try {
    const found = await repositories(githubApp()!);
    const same = found.find(({ id }) => id === before?.repository_id) ?? (found.length === 1 && !before ? found[0] : undefined);
    if (same) connect(state.project, same, actor);
    return back();
  } catch (error) {
    return back(saysOf(error));
  }
});

function connect(project: string, found: Awaited<ReturnType<typeof repositories>>[number], by: Actor) {
  const before = githubOf(project)?.repository ?? null;
  saveRepository(project, { installation: found.installation, repository_id: found.id, repository: found.full_name, private: Number(found.private) }, by.name);
  audit(by, "Connected GitHub", { target: { type: "github", id: found.id, name: found.full_name }, permission: RIGHT, at: { project }, changes: { repository: { before, after: found.full_name } } });
}

/** What Settings shows: whether GitHub is connected, what it says there, and the last thing it said. */
export function githubHere(by: Actor) {
  const project = visit(by.access, "telemetry:read", projectHere());
  const [app, mine, last] = [githubApp(), githubOf(project), lastSaid(project)];
  const mayChange = can(by.access, RIGHT, { project });
  const mayConnect = mayChange && can(by.access, CONNECTS);
  return {
    mayChange,
    mayConnect,
    /** Who connects a repository, for someone who runs the project and may not. */
    ask: mayChange && !mayConnect ? whoToAsk(authDb) : [],
    code: codeOf(project, { mayChange, mayConnect }),
    /** Vigie's App on GitHub, once someone connected it for any project. */
    app: app && mayChange ? { name: app.name, address: app.address } : null,
    /** The repository that was connected, when the key of the App can no longer be read. */
    lost: isAppLost() ? { repository: mine?.repository ?? null } : null,
    connected: app && mine ? {
      repository: mine.repository, repositoryId: mine.repository_id, private: Boolean(mine.private), address: `${githubSite()}/${mine.repository}`,
      verdict: Boolean(mine.verdict), proof: Boolean(mine.proof), block: Boolean(mine.block), by: mine.connected_by, at: mine.connected_at,
      problem: mine.problem ? { says: mine.problem, at: mine.problem_at!, isShutOut: mine.problem === SHUT_OUT } : null,
      last: last ? { number: last.number, at: last.said_at!, version: last.version, address: `${githubSite()}/${mine.repository}/pull/${last.number}`, release: releaseAddress(last.version), /** Its comment there. Null when the check alone speaks: nothing got worse, or the hour is not over. */ says: commentOn(project, last.number)?.body ?? null } : null,
    } : null,
  };
}
export type GithubHere = ReturnType<typeof githubHere>;

const READY = 3;
/** Before GitHub is connected: the last releases, each with what its pull request would have been told. */
export async function readyToSay({ access }: Actor) {
  const [project, env] = [visit(access, "telemetry:read", projectHere()), config.alertEnvironment];
  if (!can(access, "telemetry:read", { project, environment: env })) return [];
  const last = (await allReleases(env)).filter(({ silent }) => !silent).slice(0, READY);
  return Promise.all(last.map(async ({ version, at }) => {
    const page = await releasePage({ env, version });
    const verdict = verdictOf(page);
    return { version, at, state: verdict.state, worse: page.brokeInAll, says: worseText(verdict, version, []) };
  }));
}

/** The code that the settings of the server name, and the project it is shown in. Another project's is said only to who may say whose it is. */
function codeOf(here: string, { mayChange, mayConnect }: { mayChange: boolean; mayConnect: boolean }) {
  const { dir, repo, token, project: setting } = config.source;
  const name = dir || (token && repo);
  if (!name) return null;
  const project = configuredFor();
  return mayConnect || (mayChange && project?.id === here) ? { name, project: project?.name ?? null, /** What it says now. Empty: nothing. */ setting } : null;
}

/** The repositories to choose from: those the App was let into. */
export async function githubRepositories(by: Actor) {
  mayConnect(by, visit(by.access, RIGHT, projectHere()));
  return (await listed()).map(({ id, full_name, private: isPrivate }) => ({ id, name: full_name, private: isPrivate }));
}
async function listed() {
  const app = githubApp();
  if (!app) throw new HttpError(409, "Connect GitHub first.");
  return repositories(app).catch((error: unknown) => {
    throw new HttpError(502, saysOf(error));
  });
}

export async function chooseRepository({ id }: { id: number }, by: Actor) {
  const project = visit(by.access, RIGHT, projectHere());
  mayConnect(by, project);
  const found = (await listed()).find((one) => one.id === id);
  if (!found) throw new HttpError(404, "The App may not open this repository. Add it on GitHub first.");
  connect(project, found, by);
  return githubHere(by);
}

type Says = { verdict?: boolean; proof?: boolean; block?: boolean };
export function changeGithub(change: Says, by: Actor) {
  const project = managed(by);
  const mine = githubOf(project);
  if (!mine) throw new HttpError(409, "Connect GitHub first.");
  const names = (["verdict", "proof", "block"] as const).filter((name) => change[name] !== undefined && change[name] !== Boolean(mine[name]));
  if (!names.length) return githubHere(by);
  changeProject(project, Object.fromEntries(names.map((name) => [name, Number(change[name])])));
  audit(by, "Changed what is said on GitHub", { target: { type: "github", id: mine.repository_id, name: mine.repository }, permission: RIGHT, at: { project }, changes: Object.fromEntries(names.map((name) => [name, { before: Boolean(mine[name]), after: change[name] }])) });
  return githubHere(by);
}

/** What was said stays on GitHub. The App stays there too, until its owner deletes it. */
export function disconnectGithub(by: Actor) {
  const project = managed(by);
  const mine = githubOf(project);
  const address = githubApp()?.address ?? null;
  disconnect(project);
  forgetTokens();
  if (mine) audit(by, "Disconnected GitHub", { target: { type: "github", id: mine.repository_id, name: mine.repository }, permission: RIGHT, at: { project }, changes: { repository: { before: mine.repository, after: null } } });
  return { app: githubApp() ? null : address };
}

const managed = (by: Actor) => {
  const project = visit(by.access, RIGHT, projectHere());
  allow(by.access, RIGHT, { project });
  return project;
};
