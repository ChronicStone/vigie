import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type PageOptions } from "../page/options.ts";
import { isNear } from "../server/near.ts";

/** Every one has a default. `url` and the keys are better in the environment: `VIGIE_URL`, `VIGIE_BROWSER_KEY`. */
export type Options = Partial<Omit<PageOptions, "build">> & {
  /** Do not send the source maps of a build, or do not touch how they are made. */
  maps?: boolean;
  /** False for a page that runs no script of its own HTML. What has to be there before the app is then in the files of the app. */
  inline?: boolean;
};
export type Settings = Omit<PageOptions, "url"> & { url?: string; /** May send source maps. Never in the page. */ token?: string; maps: boolean; inline: boolean };
type Env = Record<string, string | undefined>;

/** The commit, as the builders say it. A release in Vigie is one text, so the server should say the same. */
export const COMMITS = ["GITHUB_SHA", "CI_COMMIT_SHA", "VERCEL_GIT_COMMIT_SHA", "CF_PAGES_COMMIT_SHA", "COMMIT_REF", "CIRCLE_SHA1", "BUILDKITE_COMMIT", "RAILWAY_GIT_COMMIT_SHA", "RENDER_GIT_COMMIT", "SOURCE_COMMIT"];

function commitOf(root: string) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: 2_000 }).toString().trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The nearest one: the pages of a server are often in a folder of it, that has none of its own. */
export function packageOf(root: string): { name?: string; version?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } {
  try {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    const above = dirname(root);
    return above === root ? {} : packageOf(above);
  }
}

export function settingsOf(options: Options, env: Env, { root, mode }: { root: string; mode: string }): Settings {
  const { name, version } = packageOf(root);
  const { url = env.VIGIE_URL, key = env.VIGIE_BROWSER_KEY, maps = true, inline = true, ...rest } = options;
  return {
    ...rest,
    url: url?.replace(/\/$/, "") || undefined,
    // One that is written where it runs has the Vigie of this machine beside it, or a key.
    key: key === LATER && mode === "development" ? env.VIGIE_BROWSER_KEY : key,
    maps,
    inline,
    token: env.VIGIE_DEPLOY_TOKEN || undefined,
    service: options.service ?? env.VIGIE_SERVICE ?? name?.replace(/^@[^/]+\//, "") ?? "web",
    release: options.release ?? env.VIGIE_RELEASE ?? env.APP_VERSION ?? COMMITS.map((commit) => env[commit]).find(Boolean) ?? commitOf(root) ?? version,
    environment: options.environment ?? env.VIGIE_ENVIRONMENT ?? env.APP_ENV ?? mode,
  };
}

/** `vigie` on this machine takes the first free port from 5310. */
export async function findLocal(): Promise<string | undefined> {
  const found = await Promise.all(
    Array.from({ length: 6 }, async (_, index) => {
      const url = `http://localhost:${5310 + index}`;
      try {
        const answer = (await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) })).json()) as { mode?: string };
        return answer.mode ? url : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return found.find(Boolean);
}

/** Of a build that is for a place not known yet: its pages are silent until whoever puts them there writes the key in their tag. */
export const LATER = "later";

/** Vigie takes source maps from who has a token. The one of this machine asks for none, and for no key: with one, it is a server that only looks near. */
export const takesMaps = ({ url, key, token, maps }: Settings) => maps && Boolean(url && (token || !key && /^https?:\/\/(localhost|127\.0\.0\.1)[:/]?/.test(url)));

/** A Vigie on a server refuses a page without a key, at each load. One that runs near asks for none. */
export const pagesSend = ({ url, key }: { url?: string; key?: string }) => Boolean(url && (key || isNear(url)));
export const KEYLESS = "no VIGIE_BROWSER_KEY, so the pages send nothing";
export const WAITING = "the pages send nothing until they are given a key";
/** Where the tag is in no HTML that anyone can write in after the build, a key that comes later never comes. */
export const keyNow = (settings: { key?: string }) => { if (settings.key === LATER) settings.key = undefined; };

/** What the page may know. The token stays here. */
export const pageOptions = ({ token: _, maps: __, inline: ___, ...settings }: Settings, build?: string): PageOptions => ({ ...settings, url: settings.url!, build });
