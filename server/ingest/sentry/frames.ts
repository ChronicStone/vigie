// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import { DEBUG_ID, findOriginals, type Original, type Position } from "../../lib/source-map.ts";
import { readMap } from "../../state/source-maps.ts";
import type { EnvelopeItem, Json } from "./envelope.ts";
import { exceptionsOf, framesOf, MAX_FRAMES } from "./stack.ts";

// Turns the frames of a minified bundle back into the original files, lines and functions, with the maps that
// `vigie sourcemaps` stored. It runs before the stack is printed, so issues are grouped by the original code and a new
// build does not make a new issue. A frame with no map stays as it came.

/** Maps read for one request. */
const MAX_MAPS = 10;
/** More than all the stacks that wait have, or those read first would be gone before they are used. */
const MAX_CACHED = 20_000;

interface MinifiedFrame {
  frame: Json;
  debugId: string;
  position: Position;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const fileOf = (frame: Json) => text(frame.abs_path) || text(frame.filename);

function debugIds(event: Json): Map<string, string> {
  const images = (event.debug_meta as { images?: unknown } | null | undefined)?.images;
  const ids = new Map<string, string>();
  for (const image of Array.isArray(images) ? (images as Array<Json | null>) : []) {
    const id = text(image?.debug_id).toLowerCase();
    if (image?.type === "sourcemap" && text(image.code_file) && DEBUG_ID.test(id)) ids.set(text(image.code_file), id);
  }
  return ids;
}

function minifiedFrame(frame: Json, ids: Map<string, string>): MinifiedFrame | null {
  const debugId = ids.get(fileOf(frame));
  const { lineno, colno } = frame;
  if (!debugId || !Number.isInteger(lineno) || !Number.isInteger(colno) || (lineno as number) < 1 || (colno as number) < 1) return null;
  return { frame, debugId, position: { line: (lineno as number) - 1, column: (colno as number) - 1 } };
}

const REFLECTIVE: ReadonlySet<string> = new Set(["call", "apply", "bind"]);

// A map names the thing at a position, not the function around it. So a function's name is read where it was called: at
// the frame below it. Failing that, the bundle's own name is kept if it is too long to be a minified one.
export function functionName(said: string, caller: Original | null | undefined): string | undefined {
  if (caller?.name && !REFLECTIVE.has(caller.name)) return caller.name;
  const parts = said.split(/[. ]/);
  const own = parts.at(-1) ?? "";
  if (own.length <= 3 || own === "<anonymous>") return undefined;
  return parts.length > 1 && (parts.at(-2) as string).length > 3 ? parts.slice(-2).join(".") : own;
}

function rewrite(frame: Json, original: Original, caller: Original | null | undefined): void {
  frame.function = functionName(text(frame.function), caller);
  frame.abs_path = original.source;
  frame.filename = original.source;
  frame.lineno = original.line + 1;
  frame.colno = original.column + 1;
}

/** What was found, kept while Vigie runs: an error that repeats is looked up once. */
const cache = new Map<string, Original | null>();
const cacheKey = (project: string, { debugId, position }: Minified) => `${project}/${debugId}:${position.line}:${position.column}`;
/** A map that arrives late must count for the next error. */
export const forgetFrames = () => cache.clear();

function remember(key: string, original: Original | null) {
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, original);
}

/**
 * Reading a map takes up to a tenth of a second in which Vigie does nothing else, and the key of a page is enough to ask for
 * another place each time. So what senders ask for has a second of it, which fills again at a fifth of the clock. Pages have
 * one of their own. Past it a stack stays as it came, and is read when somebody opens it.
 */
export type Asks = "server" | "page" | "person";
const MOST_READING = 1_000;
const FILLS = 0.2;
const time = { server: { left: MOST_READING, at: 0 }, page: { left: MOST_READING, at: 0 } };
function timeLeft(who: Asks, now: number) {
  if (who === "person") return Infinity;
  const own = time[who];
  own.left = Math.min(MOST_READING, own.left + (now - own.at) * FILLS);
  own.at = now;
  return own.left;
}

const unread = new Set<string>();
/** Whether stacks of this project stayed as they came for want of time, since it was last asked. */
export const someUnread = (project: string) => unread.delete(project);

/** One place in one file of a build. */
export type Minified = Pick<MinifiedFrame, "debugId" | "position">;

/** Reads the maps of these places, and says whether there was time for all of them. */
export function readPlaces(project: string, frames: readonly (Minified | null)[], who: Asks = "server", most = MAX_MAPS) {
  const missing = Map.groupBy(frames.filter((frame): frame is Minified => frame !== null && !cache.has(cacheKey(project, frame))), ({ debugId }) => debugId);
  // One at a time, so that only one map is in memory.
  for (const [debugId, wanted] of [...missing].slice(0, most)) {
    const began = performance.now();
    if (timeLeft(who, began) <= 0) {
      unread.add(project);
      return false;
    }
    try {
      const map = readMap(project, debugId);
      if (!map) continue;
      const originals = findOriginals(map, wanted.map(({ position }) => position));
      for (const [index, frame] of wanted.entries()) remember(cacheKey(project, frame), originals[index] ?? null);
    } catch (error) {
      console.warn(`The source map ${debugId} cannot be read, so its frames stay minified: ${error instanceof Error ? error.message : error}`);
    } finally {
      if (who !== "person") time[who].left -= performance.now() - began;
    }
  }
  // Somebody who opens a stack sees what there is.
  if (missing.size <= most || who === "person") return true;
  unread.add(project);
  return false;
}
/** Where each was in the files of the app. Null when no map says it, or none that was read. */
export const originalsOf = (project: string, frames: readonly (Minified | null)[]) => frames.map((frame) => (frame && cache.get(cacheKey(project, frame))) || null);

export async function resolveFrames(project: string, items: readonly EnvelopeItem[], who: Asks = "server") {
  const stacks = items
    .filter(({ type }) => type === "event")
    .flatMap(({ payload }) => {
      const ids = debugIds(payload);
      return ids.size ? exceptionsOf(payload).map((exception) => framesOf(exception).slice(-MAX_FRAMES).map((frame) => minifiedFrame(frame, ids))) : [];
    });
  readPlaces(project, stacks.flat(), who);
  const found = originalsOf(project, stacks.flat());
  let from = 0;
  for (const stack of stacks) {
    const originals = found.slice(from, (from += stack.length));
    // Sentry's frames run from the outermost call, so a frame's caller is the one before it.
    for (const [index, minified] of stack.entries()) {
      const original = originals[index];
      if (minified && original) rewrite(minified.frame, original, originals[index - 1]);
    }
  }
}
