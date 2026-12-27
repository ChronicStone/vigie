import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";

/** One file of a build, by its name in it, the text of its map, and the folder that this is in. */
export type Built = { file: string; map: string; folder: string };

/** Vigie makes the same from the address of a file in a stack: see server/ingest/built.ts. */
export function mapId(build: string, file: string) {
  const hex = createHash("sha256").update(`${build}/${file}`).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

const AT_ONCE = 6;

/** What stands at the top of a repository, where an image has the code without its history. */
const TOPS = ["pnpm-workspace.yaml", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json"];
/** The highest folder with a lock file: an app of a monorepo has none of its own. */
function lockedAbove(root: string) {
  let top = root;
  for (let at = root; ; at = dirname(at)) {
    if (TOPS.some((name) => existsSync(join(at, name)))) top = at;
    if (dirname(at) === at) return top;
  }
}

/** The top of the repository, by whose paths Vigie finds the lines around an error. */
function repositoryOf(root: string) {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: 2_000 }).toString().trim() || lockedAbove(root);
  } catch {
    return lockedAbove(root);
  }
}
type SourceMap = { version?: number; sources?: (string | null)[]; sourceRoot?: string; names?: string[]; mappings?: string; sections?: { offset: unknown; map: SourceMap }[] };
/** Names, lines and positions, and nothing else that a map may hold. */
function named(map: SourceMap, built: Built, repository: string, root: string): SourceMap {
  const { folder, file } = built;
  const { version, sections, names, mappings } = map;
  // Turbopack writes a map for each part of a file.
  if (sections) return { version, sections: sections.map(({ offset, map }) => ({ offset, map: named(map, built, repository, root) })) };
  const place = (source: string | null) => {
    const [, inProject] = /^(?:turbopack|webpack):\/\/\/?(?:\[project\]|_N_E)\/(?:\.\/)?(.+)$/.exec(source ?? "") ?? [];
    if (inProject) return relative(repository, resolve(root, inProject)).split(sep).join("/").replace(/\?.*$/, "");
    if (!source || /^[a-z][a-z0-9+.-]*:|^\0/i.test(source)) return source;
    const path = resolve(folder, dirname(file), map.sourceRoot ?? "", source);
    return path.startsWith(repository + sep) ? relative(repository, path).split(sep).join("/") : source;
  };
  return { version, names, mappings, sources: map.sources?.map(place) };
}

/** Without the code itself, which Vigie would throw away. Never fails a build: the app is worth more than its stacks. */
export async function sendMaps(maps: Built[], { url, token, release, build, root }: { url: string; token?: string; /** What the pages of this build say as their version. Who sends maps has a key of the server, so Vigie believes them from then on. */ release?: string; build: string; root: string }) {
  const repository = repositoryOf(root);
  const waiting = [...maps];
  let sent = 0;
  let problem: string | undefined;
  async function work() {
    for (let one = waiting.pop(); one && !problem; one = waiting.pop()) {
      try {
        const answer = await fetch(`${url}/api/source-maps?id=${mapId(build, one.file)}${release ? `&version=${encodeURIComponent(release)}` : ""}`, {
          method: "POST",
          headers: { ...(token && { authorization: `Bearer ${token}` }), "content-type": "application/json", "content-encoding": "gzip" },
          body: gzipSync(JSON.stringify(named(JSON.parse(one.map) as SourceMap, one, repository, root))),
          signal: AbortSignal.timeout(30_000),
        });
        if (answer.ok) sent++;
        else problem = `${answer.status} ${(await answer.text()).slice(0, 200)}`;
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return { sent, problem };
}
