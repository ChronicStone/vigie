import { createSign } from "node:crypto";
import { config } from "../config.ts";

/** What Vigie asks of GitHub, as its own App: it reads which pull requests a release carries, and speaks on them. */
export class GithubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const api = () => config.source.api.replace(/\/$/, "");
/** Where people open it: github.com, or the company's own server, whose API is under /api/v3. */
export const githubSite = () => {
  const { protocol, host, pathname } = new URL(api());
  return host === "api.github.com" ? "https://github.com" : `${protocol}//${pathname.startsWith("/api/") ? host : host.replace(/^api\./, "")}`;
};

type Call = { bearer?: string; body?: unknown; method?: "GET" | "POST" | "PATCH" };
async function ask<T>(path: string, { bearer, body, method = body === undefined ? "GET" : "POST" }: Call = {}): Promise<T> {
  const response = await fetch(`${api()}${path}`, {
    method,
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "vigie", ...(bearer && { authorization: `Bearer ${bearer}` }), ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  }).catch((error: unknown) => {
    throw new GithubError(`GitHub does not answer: ${error instanceof Error ? error.message : String(error)}`, 0);
  });
  if (response.ok) return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  const { message = "" } = (await response.json().catch(() => ({}))) as { message?: string };
  throw new GithubError(`GitHub answered ${response.status}${message && `: ${message.slice(0, 200)}`}`, response.status);
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
type App = { app: number; key: string };
/** Good for nine minutes. It begins a minute ago, for a clock that is ahead of GitHub's. */
function signed({ app, key }: App, now = Math.floor(Date.now() / 1000)) {
  const said = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: String(app) })}`;
  return `${said}.${createSign("RSA-SHA256").update(said).sign(key, "base64url")}`;
}

export type MadeApp = { id: number; name: string; html_url: string; pem: string };
export const madeApp = (code: string) => ask<MadeApp>(`/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST" });

type Token = { token: string; expires_at: string };
const tokens = new Map<string, { token: string; until: number }>();
/** A key for one repository, or for all those of an installation. GitHub ends it after an hour. */
async function tokenFor(app: App, installation: number, repository?: number) {
  const name = `${app.app}/${installation}/${repository ?? "all"}`;
  const kept = tokens.get(name);
  if (kept && kept.until > Date.now()) return kept.token;
  const made = await ask<Token>(`/app/installations/${installation}/access_tokens`, { bearer: signed(app), body: repository === undefined ? { permissions: { metadata: "read" } } : { repository_ids: [repository] } });
  if (tokens.size > 200) tokens.clear();
  tokens.set(name, { token: made.token, until: Date.parse(made.expires_at) - 5 * 60_000 });
  return made.token;
}
/** To read one file of a repository. */
export const readerOf = tokenFor;
export const forgetTokens = () => tokens.clear();

export type Repository = { id: number; full_name: string; private: boolean; installation: number };
const PAGES = 10;
/** Every repository its owners let the App into. */
export async function repositories(app: App): Promise<Repository[]> {
  const places = await ask<{ id: number; suspended_at: string | null }[]>("/app/installations?per_page=100", { bearer: signed(app) });
  const lists = await Promise.all(places.filter(({ suspended_at }) => !suspended_at).map(async ({ id }) => {
    const bearer = await tokenFor(app, id);
    const found: Repository[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const { repositories: some } = await ask<{ repositories: Omit<Repository, "installation">[] }>(`/installation/repositories?per_page=100&page=${page}`, { bearer });
      found.push(...some.map((one) => ({ id: one.id, full_name: one.full_name, private: one.private, installation: id })));
      if (some.length < 100) break;
    }
    return found;
  }));
  return lists.flat().toSorted((a, b) => a.full_name.localeCompare(b.full_name));
}

export type Pull = { number: number; title: string; body: string | null; merged_at: string | null; state: "open" | "closed"; head: { sha: string } };
export type Check = { name: string; status: "in_progress" | "completed"; conclusion?: "success" | "failure" | "neutral"; title: string; summary: string; address: string };
/** On top of Vigie's one comment, so it is found again. */
export const MARK = "<!-- vigie -->";

/** One repository, as the App may use it. */
export async function repositoryOf(app: App, installation: number, id: number) {
  const bearer = await tokenFor(app, installation, id);
  // By its number: it may have been renamed, or opened to everyone, since it was chosen.
  const { full_name: name, private: isPrivate } = await ask<{ full_name: string; private?: boolean }>(`/repositories/${id}`, { bearer });
  const at = `/repos/${name}`;
  const run = ({ name: called, status, conclusion, title, summary, address }: Check) => ({ name: called, status, details_url: address, ...(conclusion && { conclusion }), output: { title, summary } });
  return {
    name,
    private: isPrivate === true,
    bearer,
    /** The commits a release adds to the one before it, the last first. */
    async commitsBetween(before: string, after: string) {
      const found: string[] = [];
      for (let page = 1; page <= PAGES; page++) {
        const { commits } = await ask<{ commits: { sha: string }[] }>(`${at}/compare/${before}...${after}?per_page=100&page=${page}`, { bearer });
        found.push(...commits.map(({ sha }) => sha));
        if (commits.length < 100) break;
      }
      return found.toReversed();
    },
    pullsOf: (commit: string) => ask<Pull[]>(`${at}/commits/${commit}/pulls?per_page=20`, { bearer }),
    openCheck: async (head: string, check: Check) => (await ask<{ id: number }>(`${at}/check-runs`, { bearer, body: { ...run(check), head_sha: head } })).id,
    changeCheck: (check: number, now: Check) => ask(`${at}/check-runs/${check}`, { bearer, method: "PATCH", body: run(now) }),
    /** The one that is there already, if Vigie stopped before it could write down that it sent it. */
    findComment: async (pull: number) => (await ask<{ id: number; body?: string; performed_via_github_app?: { id: number } | null }[]>(`${at}/issues/${pull}/comments?per_page=100`, { bearer })).find(({ body, performed_via_github_app }) => performed_via_github_app?.id === app.app && body?.startsWith(MARK))?.id,
    addComment: async (pull: number, body: string) => (await ask<{ id: number }>(`${at}/issues/${pull}/comments`, { bearer, body: { body } })).id,
    changeComment: (comment: number, body: string) => ask(`${at}/issues/comments/${comment}`, { bearer, method: "PATCH", body: { body } }),
  };
}
export type OpenRepository = Awaited<ReturnType<typeof repositoryOf>>;
