import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { nowReading } from "../access/reading.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";
import { githubApp, githubOf } from "../state/github.ts";
import { githubSite, readerOf } from "./github.ts";

const cache = new Map<string, string | null>();
const MAX_FILES = 200;
const CONTEXT = 5;

/** The project whose code the settings of the server name: the one they say, else the only one there is. With several and none named it is nobody's, because whoever reads the wrong one would see its code. */
export function configuredFor() {
  const found = authDb.query<{ id: string; name: string }, [string]>("SELECT id, name FROM project WHERE archived_at IS NULL AND ?1 IN ('', id, slug) LIMIT 2").all(config.source.project);
  return found.length === 1 ? found[0]! : null;
}
function isConfigured() {
  const what = nowReading();
  return typeof what === "string" ? what === "everything" : what.project.id === configuredFor()?.id;
}
/** Whether what is read here is the code in the folder of this machine, which is as it is now, whatever ran. */
export const readsFolder = () => config.source.dir !== "" && isConfigured();
/** The repository that holds the code: the one of the configuration, else the one this project is connected to. */
async function repositoryHere() {
  if (config.source.repo && config.source.token && isConfigured()) return { name: config.source.repo, bearer: config.source.token };
  const what = nowReading();
  const [app, mine] = [githubApp(), typeof what === "string" ? null : githubOf(what.project.id)];
  return app && mine ? { name: mine.repository, bearer: await readerOf(app, mine.installation, mine.repository_id) } : null;
}

/** A file of the app's own folder, on the machine where it is written. A path never leaves that folder, not even through a link. */
export async function localFile(dir: string, path: string) {
  // A stack is sent from outside: it may name code, never a file that holds a secret.
  if (!/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/.test(path)) return null;
  try {
    const [root, file] = await Promise.all([realpath(dir), realpath(join(dir, path))]);
    return file.startsWith(root + sep) ? await Bun.file(file).text() : null;
  } catch {
    return null;
  }
}

const around = (file: string, at: number) => {
  const from = Math.max(1, at - CONTEXT);
  return file.split("\n").slice(from - 1, at + CONTEXT).map((text, index) => ({ n: from + index, text }));
};

/** The repo path and line from one stack frame, whatever folder the app ran from. */
export function frameLocation(stack: string) {
  for (const line of stack.split("\n")) {
    if (!/^(?:.*\s)?at /.test(line) || line.includes("node_modules") || line.includes("node:")) continue;
    const match = line.match(/(?:\(|at\s)(?:file:\/\/)?([^()\s]+?):(\d+):\d+\)?\s*$/);
    if (!match) continue;
    const path = match[1]!.replace(/^\/+/, "");
    if (path.split("/").includes("..")) return null;
    // A source map names a file as the repository does. Anything else names where the app ran.
    if (!match[1]!.startsWith("/") && !/^[a-z][a-z0-9+.-]*:/i.test(match[1]!)) return { path, line: Number(match[2]) };
    return { path: path.replace(/^(?:.*?\/)?(?=app\/|apps\/|packages\/|start\/|config\/)/, ""), line: Number(match[2]) };
  }
  return null;
}

/** The same file from where the app ran, such as `app/src/cart.ts` of a container, and from the folder most apps keep their code in. */
const placesOf = (path: string) => [path, ...(/^.+?\/(?=src\/)/.test(path) ? [path.replace(/^.+?\/(?=src\/)/, "")] : [])];

/** `src/cart.ts:12`, for who has the code before them, when Vigie does not. */
export function codeOf(stack: string | null | undefined) {
  const at = stack ? frameLocation(stack) : null;
  return at ? `${placesOf(at.path).at(-1)}:${at.line}` : undefined;
}

/** The lines around the first frame of a stack that is the app's own. */
export async function sourceAround(stack: string | null | undefined, version: string | null | undefined) {
  const at = stack ? frameLocation(stack) : null;
  let file: Awaited<ReturnType<typeof fileOf>> = null;
  for (const path of at ? placesOf(at.path) : []) file ??= await fileOf(path, version);
  return at && file ? { path: file.path, line: at.line, version: version ?? "", url: file.url && `${file.url}#L${at.line}`, lines: around(file.text, at.line) } : null;
}

/** One file of the app, as it was in this release. Only a full commit names one exact file. A tag or "0.0.1" could show the wrong lines, so those show nothing. */
export async function fileOf(named: string, version: string | null | undefined): Promise<{ path: string; text: string; url: string } | null> {
  if (readsFolder()) {
    const text = await localFile(config.source.dir, named);
    return text ? { path: named, text, url: "" } : null;
  }
  if (!version || !/^[0-9a-f]{7,40}$/.test(version)) return null;
  const repository = await repositoryHere();
  if (!repository) return null;
  // Under the folder of the app, or as it is named already.
  const prefix = named.startsWith("apps/") || named.startsWith("packages/") ? "" : config.source.prefix;
  return (await fileIn(repository, `${prefix}${named}`, version)) ?? (prefix ? fileIn(repository, named, version) : null);
}

async function fileIn(repository: { name: string; bearer: string }, path: string, version: string) {
  const key = `${repository.name}:${version}:${path}`;
  if (!cache.has(key)) {
    if (cache.size >= MAX_FILES) cache.delete(cache.keys().next().value!);
    const response = await fetch(`${config.source.api}/repos/${repository.name}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${version}`, { headers: { accept: "application/vnd.github.raw+json", authorization: `Bearer ${repository.bearer}`, "user-agent": "vigie" }, signal: AbortSignal.timeout(5000) }).catch(() => null);
    cache.set(key, response?.ok ? await response.text() : null);
  }
  const text = cache.get(key);
  return text ? { path, text, url: `${githubSite()}/${repository.name}/blob/${version}/${path}` } : null;
}
