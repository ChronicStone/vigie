// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.

// A bundle and its source map carry the same debug ID, which the Sentry SDKs send with an error for each file of its stack.

/** A map without its source code. Reading one this large takes about 60 MB of memory. */
export { MOST_OF_A_MAP as MAX_SOURCE_MAP_BYTES } from "../../sdk/paths.ts";

export const DEBUG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface FlatSourceMap {
  version: 3;
  sources: Array<string | null>;
  sourceRoot?: string | null;
  names?: string[];
  mappings: string;
}

/** The form some bundlers use for a file made of several: each section's map starts at its offset. */
export interface SectionedSourceMap {
  version: 3;
  sections: Array<{ offset: { line: number; column: number }; map: FlatSourceMap }>;
}

export type SourceMap = FlatSourceMap | SectionedSourceMap;

const isStrings = (value: unknown, orNull = false): boolean => Array.isArray(value) && value.every((item) => typeof item === "string" || (orNull && item === null));
const isPosition = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;

function flat(value: unknown): FlatSourceMap | null {
  if (!value || typeof value !== "object") return null;
  const { sources, sourceRoot, names, mappings } = value as Record<string, unknown>;
  if (!isStrings(sources, true) || typeof mappings !== "string" || (names !== undefined && !isStrings(names))) return null;
  return {
    version: 3,
    sources: sources as Array<string | null>,
    ...(typeof sourceRoot === "string" && sourceRoot ? { sourceRoot } : {}),
    names: (names as string[] | undefined) ?? [],
    mappings,
  };
}

/** The parts of a version 3 source map that locate code, without the source code itself. Null when it isn't one. */
export function toSourceMap(value: unknown): SourceMap | null {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 3) return null;
  const { sections } = value as { sections?: unknown };
  if (sections === undefined) return flat(value);
  if (!Array.isArray(sections)) return null;
  const out: SectionedSourceMap["sections"] = [];
  for (const section of sections as Array<{ offset?: { line?: unknown; column?: unknown }; map?: unknown } | null>) {
    const map = flat(section?.map);
    const { line, column } = section?.offset ?? {};
    if (!map || !isPosition(line) || !isPosition(column)) return null;
    out.push({ offset: { line: line as number, column: column as number }, map });
  }
  return { version: 3, sections: out };
}

/** Where a frame is in the bundle. Both count from 0, as the map does. */
export interface Position {
  line: number;
  column: number;
}

export interface Original {
  source: string;
  line: number;
  column: number;
  /** The original name of what is at exactly this position, when the map has one. */
  name: string | undefined;
}

const BASE64 = new Int8Array(128).fill(-1);
for (const [value, char] of [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].entries()) BASE64[char.charCodeAt(0)] = value;
const COMMA = 44;
const SEMICOLON = 59;

function sourcePath(map: FlatSourceMap, index: number): string | null {
  const source = map.sources[index];
  if (!source) return null;
  const full = map.sourceRoot && !/^([a-z][a-z0-9+.-]*:|\/)/i.test(source) ? `${map.sourceRoot.replace(/\/$/, "")}/${source}` : source;
  // `webpack://app/./src/cart.ts` and `../../src/cart.ts` are both src/cart.ts.
  return full
    .replace(/^(webpack|turbopack|rollup|vite):\/\/[^/]*\//, "")
    .replace(/^(\.{0,2}\/)+/, (dots) => (dots === "/" ? "/" : ""))
    .replace(/\?.*$/, "");
}

// Walks the mappings once and keeps only what was asked for: decoded whole, a large map takes many times its size.
function findInFlat(map: FlatSourceMap, positions: Position[]): Array<Original | null> {
  const found: Array<Original | null> = positions.map(() => null);
  const at = (order: number) => positions[wanted[order] as number];
  const wanted = [...positions.keys()].sort((a, b) => {
    const [one, two] = [positions[a] as Position, positions[b] as Position];
    return one.line - two.line || one.column - two.column;
  });
  let next = 0;

  const { mappings } = map;
  const fields = [0, 0, 0, 0, 0];
  let [line, column, source, originalLine, originalColumn, name] = [0, 0, 0, 0, 0, 0];
  let [count, value, shift] = [0, 0, 0];
  // The last segment read on this line. It covers the code up to the next one, or to the end of the line.
  let segment: { column: number; source: number; line: number; originalColumn: number; name: number } | null = null;
  const settle = (before: number) => {
    for (let position = at(next); position?.line === line && position.column < before; position = at(++next)) {
      const path = segment && sourcePath(map, segment.source);
      if (!segment || !path) continue;
      found[wanted[next] as number] = {
        source: path,
        line: segment.line,
        column: segment.originalColumn,
        name: segment.column === position.column ? map.names?.[segment.name] : undefined,
      };
    }
  };

  for (let i = 0; i <= mappings.length && next < wanted.length; i++) {
    const code = i < mappings.length ? mappings.charCodeAt(i) : SEMICOLON;
    if (code !== COMMA && code !== SEMICOLON) {
      const digit = BASE64[code] ?? -1;
      if (digit < 0 || shift > 30) throw new Error("The source map's mappings are malformed");
      value += (digit & 31) * 2 ** shift;
      if (digit & 32) {
        shift += 5;
        continue;
      }
      if (count < 5) fields[count] = value % 2 ? -Math.floor(value / 2) : value / 2;
      count++;
      value = 0;
      shift = 0;
      continue;
    }
    if (count) {
      column += fields[0] as number;
      if (count >= 4) {
        source += fields[1] as number;
        originalLine += fields[2] as number;
        originalColumn += fields[3] as number;
        if (count >= 5) name += fields[4] as number;
      }
      if (at(next)?.line === line) {
        settle(column);
        // A segment with no source marks code the bundler added.
        segment = { column, source: count >= 4 ? source : -1, line: originalLine, originalColumn, name: count >= 5 ? name : -1 };
      }
      count = 0;
    }
    if (code === SEMICOLON) {
      settle(Number.POSITIVE_INFINITY);
      segment = null;
      line++;
      column = 0;
    }
  }
  return found;
}

export function findOriginals(map: SourceMap, positions: Position[]): Array<Original | null> {
  if (!("sections" in map)) return findInFlat(map, positions);
  const sectionOf = ({ line, column }: Position) => map.sections.findLastIndex(({ offset }) => offset.line < line || (offset.line === line && offset.column <= column));
  const bySection = new Map<number, number[]>();
  for (const [index, position] of positions.entries()) {
    const section = sectionOf(position);
    bySection.set(section, [...(bySection.get(section) ?? []), index]);
  }
  const out: Array<Original | null> = positions.map(() => null);
  for (const [at, indexes] of bySection) {
    const section = map.sections[at];
    if (!section) continue;
    const { offset } = section;
    const inside = indexes.map((index) => {
      const { line, column } = positions[index] as Position;
      return { line: line - offset.line, column: line === offset.line ? column - offset.column : column };
    });
    for (const [i, original] of findInFlat(section.map, inside).entries()) out[indexes[i] as number] = original;
  }
  return out;
}
