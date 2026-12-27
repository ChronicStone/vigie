import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../config.ts";
import { DEBUG_ID, MAX_SOURCE_MAP_BYTES, type SourceMap, toSourceMap } from "../lib/source-map.ts";

/**
 * The source maps of browser apps, one file each. They leave the server by no address: only the stack traces they
 * translate do. They hold paths, names and positions, never the code.
 */
const root = join(config.dataDir, "source-maps");
const folderOf = (project: string) => join(root, project.replace(/[^\w-]/g, "_"));
const pathOf = (project: string, id: string) => join(folderOf(project), `${id}.json.gz`);

/** The names of the maps of each project, so that an error of an app without any costs nothing. */
const names = new Map<string, Set<string>>();
export function mapsOf(project: string): ReadonlySet<string> {
  const folder = folderOf(project);
  if (!names.has(folder)) names.set(folder, new Set(existsSync(folder) ? readdirSync(folder).flatMap((name) => /^([\da-f-]+)\.json\.gz$/.exec(name)?.[1] ?? []) : []));
  return names.get(folder)!;
}

export function readMap(project: string, id: string): SourceMap | null {
  if (!DEBUG_ID.test(id) || !mapsOf(project).has(id)) return null;
  try {
    return toSourceMap(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(pathOf(project, id))))));
  } catch {
    return null;
  }
}

/** Null when this is no source map, or one too large to be read while an error waits. */
export async function saveMap(project: string, id: string, sent: unknown): Promise<{ bytes: number } | null> {
  const map = toSourceMap(sent);
  const text = map && JSON.stringify(map);
  if (!text || !DEBUG_ID.test(id) || Buffer.byteLength(text) > MAX_SOURCE_MAP_BYTES) return null;
  mkdirSync(folderOf(project), { recursive: true, mode: 0o700 });
  const path = pathOf(project, id);
  const partial = `${path}.${crypto.randomUUID()}`;
  const bytes = Bun.gzipSync(text);
  await Bun.write(partial, bytes, { mode: 0o600 });
  await rename(partial, path);
  (mapsOf(project) as Set<string>).add(id);
  return { bytes: bytes.byteLength };
}

const DAY = 86_400_000;
/** Longer than any telemetry that could still need one arrives late. A build that ships again sends its maps again. */
const KEPT_DAYS = 180;
export async function forgetMaps(now = Date.now()) {
  const list = (folder: string) => {
    try {
      return readdirSync(folder).map((name) => join(folder, name));
    } catch {
      return [];
    }
  };
  for (const file of list(root).flatMap(list)) if (statSync(file).mtimeMs < now - KEPT_DAYS * DAY) await rm(file, { force: true });
  names.clear();
}
