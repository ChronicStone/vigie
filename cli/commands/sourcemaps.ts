// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { RELEASED } from "../../sdk/paths.ts";
import { buildOf, mapId } from "../../server/lib/map-id.ts";
import { MAX_SOURCE_MAP_BYTES, type SourceMap, toSourceMap } from "../../server/lib/source-map.ts";
import { Misused } from "../ending.ts";
import { bad } from "../say.ts";
import { type Sender } from "./receipt.ts";

/**
 * A bundle and its map get the same debug ID. The bundle says its own when it loads, under a stack trace that names its
 * file, which is where the Sentry SDKs look for it. Vigie then finds the map by it. Sentry's bundler plugins add the
 * same line, and a bundle that has one is not changed.
 */
const LINE_ID = /sentry-dbid-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const line = (id: string) =>
  `!function(){try{var e="undefined"!=typeof globalThis?globalThis:"undefined"!=typeof window?window:"undefined"!=typeof self?self:global,n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]="${id}",e._sentryDebugIdIdentifier="sentry-dbid-${id}")}catch(e){}}();`;

const HASHBANG = /^#!.*\n/;
/** "use strict" and the like count only at the top of a file, so the line put above them repeats them. */
const DIRECTIVES = /^(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/.*\n)*((?:(["'])use [a-z -]+\2\s*;\s*)+)/;
const MAP_URL = /^\/\/[#@] ?sourceMappingURL=(\S+)\s*$/gm;
const AT_ONCE = 6;

/** The same files give the same ID, so a build that runs again does not store its maps twice. */
export function debugIdFor(code: string, map: string): string {
  const hex = createHash("sha256").update(code).update("\0").update(map).digest("hex");
  const variant = "89ab"[Number.parseInt(hex[16]!, 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Puts the line at the top of a bundle, and moves its map down by one. */
export function withDebugId<T extends object>(code: string, map: T, id: string): { code: string; map: T } {
  const hashbang = HASHBANG.exec(code)?.[0] ?? "";
  const body = code.slice(hashbang.length);
  const directives = DIRECTIVES.exec(body)?.[1]?.trim() ?? "";
  const { mappings, sections } = map as { mappings?: string; sections?: { offset: { line: number; column: number } }[] };
  return {
    code: `${hashbang}${directives}${line(id)}\n${body}`,
    map: {
      ...map,
      ...(typeof mappings === "string" && { mappings: `;${mappings}` }),
      ...(sections && { sections: sections.map((section) => ({ ...section, offset: { ...section.offset, line: section.offset.line + 1 } })) }),
      debug_id: id,
    },
  };
}

function scripts(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : scripts(path);
      return entry.isFile() && /\.[cm]?js$/.test(entry.name) ? [path] : [];
    });
}

/** The file the bundle names, or the one beside it: a "hidden" source map is made without naming it. */
function mapFileOf(file: string, code: string): string | null {
  const named = [...code.matchAll(MAP_URL)].at(-1)?.[1];
  const candidates = [named && !/^[a-z][a-z0-9+.-]*:/i.test(named) ? join(dirname(file), basename(named.split(/[?#]/)[0]!)) : undefined, `${file}.map`];
  return candidates.find((candidate) => candidate !== undefined && existsSync(candidate)) ?? null;
}

/** Every map of a folder, of a style sheet or of a package too: whoever publishes the folder publishes them. */
function mapsIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".map")).toSorted();
}
const stillIn = (folder: string, left: readonly string[]) => `Still in ${relative(process.cwd(), folder) || folder}: ${left.join(", ")}. Whoever fetches ${left.length === 1 ? "it" : "them"} reads your code: do not publish the folder with ${left.length === 1 ? "it" : "them"}.`;
const inside = (folder: string, file: string) => !relative(resolve(folder), resolve(file)).startsWith("..");

type Bundle = { file: string; mapFile: string; id: string; map: SourceMap };
function prepare(file: string, name: string): Bundle | null {
  const code = readFileSync(file, "utf8");
  const mapFile = mapFileOf(file, code);
  if (!mapFile) return null;
  const text = readFileSync(mapFile, "utf8");
  let full: object | null = null;
  try {
    full = JSON.parse(text) as object;
  } catch {
    // Said below, with the name of the file.
  }
  if (!full || !toSourceMap(full)) throw new Error(`${basename(mapFile)}, the map of ${name}, is not a version 3 source map.`);
  let id = LINE_ID.exec(code)?.[1]?.toLowerCase();
  if (!id) {
    id = debugIdFor(code, text);
    const changed = withDebugId(code, full, id);
    full = changed.map;
    writeFileSync(mapFile, JSON.stringify(full));
    writeFileSync(file, changed.code);
  }
  const map = toSourceMap(full)!;
  if (Buffer.byteLength(JSON.stringify(map)) > MAX_SOURCE_MAP_BYTES) throw new Error(`The map of ${name} is over ${MAX_SOURCE_MAP_BYTES / 1024 / 1024} MB without its code. Split the bundle into smaller files.`);
  return { file: name, mapFile, id, map };
}

/** Links the files of a build to their maps, and sends the maps without the code. For after the build and before the deploy: it changes the files. `left`: what should have gone from the folder and is still there. */
export async function sendSourceMaps(sender: Sender, folder: string, { deleteMaps = false } = {}) {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Misused(`${folder} is not a folder.`);
  const files = scripts(folder);
  const bundles = files.flatMap((file) => prepare(file, relative(folder, file)) ?? []);
  if (!bundles.length) throw new Error(`No JavaScript file in ${folder} has a source map. Turn them on in your bundler, such as build.sourcemap in Vite.`);
  let taken: Bundle[];
  let receipt: string | undefined;
  try {
    taken = await sendAll(sender, bundles);
    receipt = sender.keep();
  } catch (error) {
    if (deleteMaps) bad(stillIn(folder, mapsIn(folder)));
    throw error;
  }
  // Vigie has them, or the receipt does: a build whose Vigie is away is published all the same.
  if (deleteMaps) for (const { mapFile } of bundles) try { rmSync(mapFile, { force: true }); } catch { /* It is named below. */ }
  const left = deleteMaps ? [...mapsIn(folder), ...(receipt && inside(folder, receipt) ? [relative(folder, resolve(receipt))] : [])] : [];
  if (left.length) bad(stillIn(folder, left));
  return { sent: taken.map(({ file, id }) => ({ file, id })), without: files.length - bundles.length, left };
}

/** Those that Vigie took. Those it did not, because it is away, are in the receipt. */
async function sendAll<M extends { id: string; map: object }>(sender: Sender, maps: readonly M[]): Promise<M[]> {
  const taken: M[] = [];
  for (let i = 0; i < maps.length; i += AT_ONCE) {
    await Promise.all(maps.slice(i, i + AT_ONCE).map(async (each) => {
      if (await sender.send("a source map", `${RELEASED.sourceMaps}?id=${each.id}`, gzipSync(JSON.stringify(each.map)))) taken.push(each);
    }));
  }
  return taken;
}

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

/** The top of the repository: the lines around an error are read there, by the path of the file in it. */
function repositoryOf(folder: string) {
  const { status, stdout } = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: folder, encoding: "utf8" });
  return status === 0 && stdout.trim() ? stdout.trim() : lockedAbove(resolve(folder));
}

/**
 * The maps of a server, beside the release it is: its files stay as they are. An error names its file, and Vigie knows the
 * service and the version it comes from.
 */
export async function sendReleaseMaps(sender: Sender, folder: string, { service, version }: { service: string; version: string }) {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Misused(`${folder} is not a folder.`);
  const root = repositoryOf(folder);
  const maps = scripts(folder).flatMap((file) => {
    const mapFile = mapFileOf(file, readFileSync(file, "utf8"));
    const map = mapFile && toSourceMap(JSON.parse(readFileSync(mapFile, "utf8")));
    if (!mapFile || !map) return [];
    const inRepository = (source: string | null, sourceRoot = "") => {
      const path = source && !/^[a-z][a-z0-9+.-]*:/i.test(source) ? resolve(dirname(mapFile), sourceRoot, source) : null;
      return path?.startsWith(root + sep) ? relative(root, path).split(sep).join("/") : source;
    };
    const named = "sections" in map ? map : { ...map, sourceRoot: undefined, sources: map.sources.map((source) => inRepository(source, map.sourceRoot ?? "")) };
    return [{ id: mapId(buildOf(service, version), relative(folder, file).split(sep).join("/")), map: named }];
  });
  if (!maps.length) throw new Error(`No JavaScript file in ${folder} has a source map. Turn on "sourceMap" in tsconfig.json, or in your bundler.`);
  return (await sendAll(sender, maps)).length;
}
