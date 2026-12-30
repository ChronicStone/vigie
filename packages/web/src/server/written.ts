import { type SourceMap } from "node:module";
import { builtin } from "./runtime.ts";

/** As an address, or as a path of this machine: a whole word, which is read once, and where the path starts in it. */
const PLACE = /(?<![^\s():])((?:file:\/\/(?:\/[A-Z]:)?|[A-Z]:(?=\\))?[^\s():]+):(\d+):(\d+)/gi;
const STARTS = /^file:|(?<![\w:/.])(?:[A-Z]:\\|\/)/;
const addressOf = (file: string) => (file.startsWith("file:") ? file : `file://${file.startsWith("/") ? "" : "/"}${file.replaceAll("\\", "/")}`);
const maps = new Map<string, SourceMap | undefined>();

function mapOf(file: string) {
  if (maps.has(file)) return maps.get(file);
  let map: SourceMap | undefined;
  try {
    const { SourceMap } = builtin("node:module")!;
    map = new SourceMap(JSON.parse(builtin("node:fs")!.readFileSync(new URL(`${file}.map`), "utf8")));
  } catch {
    // A file that nobody made of others.
  }
  maps.set(file, map);
  return map;
}

/**
 * While one writes an app, its server is files made of many others, and Vigie has no map of it. The one beside
 * leads to the file and the line that someone wrote. In production the build sent its maps, and nothing of this runs.
 */
export const asWritten = (stack: string) =>
  stack.replace(PLACE, (place, word: string, line: string, column: string) => {
    const from = word.search(STARTS);
    const file = word.slice(from);
    if (from < 0 || file.includes("node_modules")) return place;
    const address = addressOf(file);
    const found = mapOf(address)?.findEntry(Number(line) - 1, Number(column) - 1);
    if (!found || !("originalSource" in found) || !found.originalSource) return place;
    const { href, pathname } = new URL(found.originalSource, address);
    return `${word.slice(0, from)}${file.startsWith("/") ? decodeURIComponent(pathname) : href}:${found.originalLine + 1}:${found.originalColumn + 1}`;
  });
