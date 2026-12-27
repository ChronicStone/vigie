import { reading } from "../access/reading.ts";
import { projectNamed } from "../access/store.ts";
import { dt } from "../api/http.ts";
import { allReleases, releasePage } from "../api/releases.ts";
import { config } from "../config.ts";
import { query } from "../lib/clickhouse.ts";
import { GithubError, type OpenRepository, type Pull, repositoryOf } from "../lib/github.ts";
import { authDb } from "../state/auth-db.ts";
import { changeProject, changePull, fixesOf, fixesSince, type GithubApp, githubApp, type GithubProject, githubProjects, type GithubPull, type GithubRelease, knownReleases, pullsOf, saveComment, saveFix, savePull, saveRelease, verdictsOn, commentOn } from "../state/github.ts";
import { issueNamed, lookAtFix, titleOfFix } from "./fixes.ts";
import { checkName, commentOf, fixedIn, fixText, forPublic, saidCheck, verdictOf, waitingCheck, worseText } from "./words.ts";

/**
 * Tells GitHub what a release changed and whether a fix holds, on the pull requests it carries. Vigie asks GitHub, and
 * GitHub never calls Vigie, so one that nobody can reach from outside does this too.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** One that is older than that when Vigie hears of it is not news. */
const LATE = 6 * HOUR;
/** Nothing is said to be worse before that, and it is looked at again this often. */
/** GitHub did not answer in all that time. */
const GIVEN_UP = 2 * DAY;
const SOONEST = 15 * MINUTE;
const AGAIN = 5 * MINUTE;
const SETTLED = 2 * MINUTE;
const FIX_WATCHED = 14 * DAY;
const [MOST_COMMITS, MOST_PULLS, AT_ONCE] = [60, 20, 6];

type Release = Awaited<ReturnType<typeof allReleases>>[number];
type Place = { to: GithubProject; github: OpenRepository; env: string; now: number; /** The services that say their version now. */ everyone: string[] };

const looked = new Map<string, number>();
function isDue(what: string, now: number) {
  if (now - (looked.get(what) ?? 0) < AGAIN) return false;
  if (looked.size > 5000) looked.clear();
  looked.set(what, now);
  return true;
}

const isCommit = (text: string) => /^[0-9a-f]{7,40}$/i.test(text);
const commitOf = ({ commit, version }: Pick<Release, "commit" | "version">) => (isCommit(commit) ? commit : isCommit(version) ? version : null);

/** A commit GitHub does not know, or a pull request nobody may write on any more: the others go on. */
const isAboutOne = (error: unknown): error is GithubError => error instanceof GithubError && (error.status === 410 || error.status === 404 || error.status === 422 || (error.status === 403 && !/rate limit/i.test(error.message)));
async function unlessGone<T>(run: () => Promise<T>, otherwise: T, note?: (error: GithubError) => void): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isAboutOne(error)) throw error;
    note?.(error);
    return otherwise;
  }
}

/** What ran in its place until then. It may be the first version Vigie ever heard, which counts as no release: nobody knows when it went out. */
async function commitBefore({ at, services, version }: Release, all: readonly Release[], env: string) {
  const [ran] = await query<{ version: string }>("SELECT ServiceVersion AS version FROM logs WHERE Environment = {env:String} AND ServiceName IN {services:Array(String)} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp < toDateTime64({at:String}, 3) AND ServiceVersion NOT IN ('', {version:String}) GROUP BY version ORDER BY max(Timestamp) DESC LIMIT 1", { params: { env, services, version, from: dt(at - 30 * DAY), at: dt(at) } });
  return ran ? commitOf(all.find((one) => one.version === ran.version) ?? { commit: "", version: ran.version }) : null;
}

/** The pull requests that a release brings since the one before it, and the open one it was made from. */
async function pullsIn(release: Release, all: readonly Release[], { github, env }: Place): Promise<Pull[]> {
  const commit = commitOf(release);
  if (!commit) return [];
  const before = await commitBefore(release, all, env);
  const between = before ? await unlessGone(() => github.commitsBetween(before, commit), []) : [];
  const commits = [...new Set([...(between.some((sha) => sha.startsWith(commit)) ? [] : [commit]), ...between])].slice(0, MOST_COMMITS);
  const found = new Map<number, Pull>();
  for (let i = 0; i < commits.length && found.size < MOST_PULLS; i += AT_ONCE) {
    const lists = await Promise.all(commits.slice(i, i + AT_ONCE).map((sha) => unlessGone(() => github.pullsOf(sha), [])));
    for (const pull of lists.flat()) if (pull.merged_at || (pull.state === "open" && pull.head.sha.startsWith(commit))) found.set(pull.number, pull);
  }
  return [...found.values()].slice(0, MOST_PULLS);
}

/** Writes down whom a new release concerns, before anything is said. */
async function takeUp(release: Release, all: readonly Release[], place: Place) {
  const { to, env } = place;
  const pulls = await pullsIn(release, all, place);
  for (const pull of pulls) {
    savePull(to.project_id, { number: pull.number, version: release.version, head: pull.head.sha });
    if (!pull.merged_at) continue;
    for (const issue of fixedIn(pull)) {
      // In a repository of several services, the fix is out when the service that failed is.
      if (!release.services.includes(issueNamed(issue, env)?.service ?? "")) continue;
      saveFix({ project_id: to.project_id, number: pull.number, issue, released_at: release.at, version: release.version });
    }
  }
  saveRelease(to.project_id, release.version, pulls.length ? "waiting" : "done", release.at);
}

/** Its one comment, sent when it changed and only then. */
async function comment(number: number, { to, github, env, now }: Place) {
  const fixes = to.proof ? fixesOf(to.project_id, number).flatMap((fix) => (fix.state === "waiting" ? [] : [fixText({ ...fix, state: fix.state, title: titleOfFix(fix, env) }, !github.private)])) : [];
  const text = commentOf([...(to.verdict ? verdictsOn(to.project_id, number) : []), ...fixes]);
  const sent = commentOn(to.project_id, number);
  if (!text || text === sent?.body) return;
  let id = sent?.id ?? (await github.findComment(number));
  if (id === undefined) id = await github.addComment(number, text);
  else await github.changeComment(id, text);
  saveComment(to.project_id, number, id, text, now);
}

async function sayVerdict(kept: GithubRelease, release: Release, place: Place, note: (error: GithubError) => void) {
  const { to, github, env, now } = place;
  const pulls = pullsOf(to.project_id, kept.version);
  const name = checkName(release.services, place.everyone);
  const together = (pull: GithubPull) => pulls.filter(({ number }) => number !== pull.number).map(({ number }) => number);
  if (!to.verdict || !pulls.length || now > release.at + GIVEN_UP) return saveRelease(to.project_id, kept.version, "done", kept.at, kept.worse);
  for (const pull of pulls.filter(({ check_id }) => check_id === null)) {
    await unlessGone(async () => changePull(pull, { check_id: await github.openCheck(pull.head, waitingCheck(name, kept.version, together(pull))), said_at: now }), undefined, note);
  }
  if (now < release.at + SOONEST || !isDue(`${to.project_id}/${kept.version}`, now)) return;
  const page = await releasePage({ env, version: kept.version });
  const over = page.read - page.to >= SETTLED;
  const full = verdictOf(page);
  if (!over && (full.state !== "worse" || kept.worse === page.brokeInAll)) return;
  const verdict = github.private ? full : forPublic(full);
  for (const pull of pullsOf(to.project_id, kept.version)) {
    // Said to be worse early on, and fine over the whole hour: the comment says so too, instead of being left there wrong.
    changePull(pull, { verdict: verdict.state === "worse" || kept.worse ? worseText(verdict, kept.version, together(pull)) : "" });
    await unlessGone(async () => {
      if (pull.check_id !== null) await github.changeCheck(pull.check_id, saidCheck(name, verdict, kept.version, together(pull), Boolean(to.block)));
      changePull(pull, { said_at: now });
      await comment(pull.number, place);
    }, undefined, note);
  }
  saveRelease(to.project_id, kept.version, over ? "done" : "waiting", kept.at, page.brokeInAll);
}

async function turn(app: GithubApp, to: GithubProject, now: number) {
  const env = config.alertEnvironment;
  const kept = new Map(knownReleases(to.project_id).map((one) => [one.version, one]));
  const heard = await query<{ version: string; service: string }>("SELECT DISTINCT ServiceVersion AS version, ServiceName AS service FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND ServiceVersion != '' LIMIT 1000", { params: { env, from: dt(now - 15 * MINUTE) } });
  const fresh = [...new Set(heard.map(({ version }) => version))].filter((version) => !kept.has(version));
  const waiting = [...kept.values()].some(({ state }) => state === "waiting");
  const dueFixes = () => (to.proof ? fixesSince(to.project_id, now - FIX_WATCHED).filter((fix) => isDue(`${to.project_id}/${fix.number}/${fix.issue}`, now)) : []);
  const fixes = dueFixes();
  if (!fresh.length && !waiting && !fixes.length) return;

  const all = fresh.length || waiting ? await allReleases(env) : [];
  const isNews = ({ at }: Release) => at >= Math.max(to.connected_at - HOUR, now - LATE);
  const news = fresh.flatMap((version) => {
    const release = all.find((one) => one.version === version);
    if (release && isNews(release) && commitOf(release)) return [release];
    saveRelease(to.project_id, version, "done", release?.at ?? now);
    return [];
  });
  if (!news.length && !waiting && !fixes.length) return;

  const github = await repositoryOf(app, to.installation, to.repository_id);
  if (github.name !== to.repository || github.private !== Boolean(to.private)) changeProject(to.project_id, { repository: github.name, private: Number(github.private) });
  const place = { to, github, env, now, everyone: [...new Set(heard.map(({ service }) => service))] };
  let problem: string | null = null;
  const note = (error: GithubError) => void (problem ??= saysOf(error));
  for (const release of news) await takeUp(release, all, place);
  fixes.push(...dueFixes());
  for (const one of knownReleases(to.project_id).filter(({ state }) => state === "waiting")) {
    const release = all.find(({ version }) => version === one.version);
    if (release) await sayVerdict(one, release, place, note);
    else saveRelease(to.project_id, one.version, "done", one.at, one.worse);
  }
  for (const fix of fixes) await lookAtFix(fix, to, env, now);
  for (const number of new Set(fixes.map((fix) => fix.number))) {
    await unlessGone(() => comment(number, place), undefined, note);
  }
  if (problem) throw new GithubError(problem, 403);
  if (to.problem) changeProject(to.project_id, { problem: null, problem_at: null });
}

/** What a person mends on GitHub, by letting the App in again. */
export const SHUT_OUT = "The App may no longer open this repository. Install it again on GitHub.";
export const saysOf = (error: unknown) => {
  if (!(error instanceof GithubError)) return "Vigie could not read this release. Its own logs say why.";
  if (error.status === 401) return "GitHub no longer knows this App. Disconnect, then connect again.";
  if (error.status === 404) return SHUT_OUT;
  return error.message;
};

/** One turn for every project that chose a repository. One that fails says so in Settings, and is tried again next time. */
export async function tellGithub(now = Date.now()) {
  const app = githubApp();
  if (!app) return;
  for (const to of githubProjects()) {
    const project = projectNamed(authDb, to.project_id);
    if (!project || project.archived) continue;
    // What is written there is read by whoever opens the pull request: no person, and no other environment.
    const mine = { project: { id: project.id, dataKey: project.dataKey }, environments: new Set([config.alertEnvironment]), people: new Set<string>() };
    try {
      await reading(mine, () => turn(app, to, now));
    } catch (error) {
      if (!(error instanceof GithubError)) console.error("Telling GitHub failed:", error);
      changeProject(to.project_id, { problem: saysOf(error), problem_at: now });
    }
  }
}
export const lookAgain = () => looked.clear();
