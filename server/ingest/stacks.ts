import { type OfProject } from "../access/types.ts";
import { buildOf, mapId } from "../lib/map-id.ts";
import { type Original } from "../lib/source-map.ts";
import { mapsOf } from "../state/source-maps.ts";
import { type Asks, functionName, type Minified, originalsOf, readPlaces } from "./sentry/frames.ts";

/**
 * Every stack goes through here, whoever sent it: a page, a server, OpenTelemetry or a Sentry SDK. It is put back in the
 * files of the app with the maps that its build sent. A map is found by the build and the file, so nothing has to be
 * written in the files themselves. The build is the one that the event names, else the service and its version.
 */
const MOST_FRAMES = 50;
/** `https://shop.example/base/assets/cart-x1.js` may be `base/assets/cart-x1.js` or `assets/cart-x1.js` for the build. */
const DEEPEST = 10;

type Frame = { name: string; file: string; line: number; column: number };
/** `at pay (https://…/cart.js:1:20)` of Chrome and Node, or `pay@https://…/cart.js:1:20` of Firefox and Safari. */
function frameOf(line: string): Frame | null {
  const [, chrome, rest] = /^\s*at (?:(.*?) \()?(.+?)\)?$/.exec(line) ?? [];
  const [, other, place] = rest ? [undefined, chrome ?? "", rest] : (/^([^@]*)@(.+)$/.exec(line) ?? []);
  const [, file, row, column] = /^(.*):(\d+):(\d+)$/.exec(place ?? "") ?? [];
  return file ? { name: (other ?? "").replace(/^[\w ]+\*/, "").replace(/^.*\/<$/, "").replace(/^async /, ""), file, line: Number(row), column: Number(column) } : null;
}

const BUILT = /\.[cm]?js(?:$|[?#])/;
const LIBRARY = /(?:^|\/)node_modules\//;
/** The names that a file may have in its build, the longest first. */
function namesOf(address: string) {
  if (!BUILT.test(address) || LIBRARY.test(address)) return [];
  const parts = address.replace(/^[a-z-]+:\/\/[^/]*/i, "").replace(/[?#].*$/, "").split(/[\\/]/).filter(Boolean).slice(-DEEPEST);
  return parts.map((_, index) => parts.slice(index).join("/"));
}

/** Which map is of each file. A build is in one folder, so what is in front of its files is the same for all of them. */
function idsOf(known: ReadonlySet<string>, build: string, files: string[]) {
  const found = files.flatMap((file) => {
    for (const name of namesOf(file)) {
      const id = mapId(build, name);
      if (known.has(id)) return [{ file, id, folder: file.replace(/[?#].*$/, "").slice(0, -name.length) }];
    }
    return [];
  });
  const [folder] = [...Map.groupBy(found, (one) => one.folder)].toSorted(([a, one], [b, other]) => other.length - one.length || a.length - b.length)[0] ?? [];
  return new Map(found.filter((one) => one.folder === folder).map(({ file, id }) => [file, id]));
}

/** A library calls what it was given by a name of its own, such as `listener`: that is no name of the app. */
const namedBy = (caller: Original | null | undefined, frame: Original) => (caller && LIBRARY.test(caller.source) && !LIBRARY.test(frame.source) ? null : caller);
const printed = (name: string | undefined, place: string) => (name ? `    at ${name} (${place})` : `    at ${place}`);

/** The lines of a stack, and the place in a map that each of them has. Null when no map is of it. */
function placesIn(project: string, builds: string[], stack: string) {
  const known = mapsOf(project);
  if (!known.size || !BUILT.test(stack.replace(/:\d+:\d+\)?$/gm, ""))) return null;
  const lines = stack.split("\n");
  const frames = lines.map(frameOf);
  const files = [...new Set(frames.slice(0, MOST_FRAMES).flatMap((frame) => (frame ? [frame.file] : [])))];
  const ids = builds.map((build) => idsOf(known, build, files)).find(({ size }) => size > 0);
  if (!ids) return null;
  const places = frames.map((frame): Minified | null => {
    const debugId = frame && ids.get(frame.file);
    return debugId ? { debugId, position: { line: frame.line - 1, column: frame.column - 1 } } : null;
  });
  return { lines, frames, places };
}

/** The same text when no map says more. `calls`: each line called the one above it, and so knows its name. In a stack of components it only holds it. */
export function originalStack(project: string, builds: string[], stack: string, calls = true, who?: Asks) {
  const read = placesIn(project, builds, stack);
  if (!read) return stack;
  const { lines, frames, places } = read;
  // Half of it read would be an error of its own: neither the one that came nor the one that is read whole.
  if (!readPlaces(project, places, who)) return stack;
  const originals = originalsOf(project, places);
  return lines
    .map((line, index) => {
      const [frame, original] = [frames[index], originals[index]];
      return frame && original ? printed(functionName(frame.name, calls ? namedBy(originals[index + 1], original) : null), `${original.source}:${original.line + 1}:${original.column + 1}`) : line;
    })
    .join("\n");
}

type Fields = Record<string, string>;
type Row = { ServiceName: string; ServiceVersion: string; LogAttributes?: Fields; SpanAttributes?: Fields; EventsAttributes?: Fields[] };
const STACK = /(?:^|\.)(?:stack|stacktrace)$/;
export const buildsOf = ({ ServiceName, ServiceVersion: known }: Pick<Row, "ServiceName" | "ServiceVersion">, fields: Fields, ServiceVersion = known || fields["page.version"]) => [fields.build, ServiceVersion && buildOf(ServiceName, ServiceVersion)].flatMap((build) => build || []);

/** Of what one line says. A page of Vigie reads old lines with it too: their maps may have come after them. */
export function readFields(project: string, builds: string[], fields: Fields, missed?: (stack: string) => void, who: Asks = "person") {
  for (const [name, stack] of Object.entries(fields)) {
    if (!STACK.test(name) || !stack) continue;
    const original = originalStack(project, builds, stack, name !== "component.stack", who);
    if (original === stack) missed?.(stack);
    else fields[name] = original;
  }
}

/** Maps read for one request: as many files as a build may break in at once. */
const MOST_MAPS = 50;
export function putBack(rows: Row[], { id }: Pick<OfProject, "id">, fromPage = false, now = Date.now()) {
  const who = fromPage ? "page" : "server";
  if (!mapsOf(id).size) return void eachStack(rows, (builds, fields) => readFields(id, builds, fields, (stack) => miss(id, builds, stack, now, who)));
  // Each map is read once for all the errors that came together. What follows finds them in memory.
  const places: (Minified | null)[] = [];
  eachStack(rows, (builds, fields) => {
    for (const [name, stack] of Object.entries(fields)) if (STACK.test(name) && stack) places.push(...(placesIn(id, builds, stack)?.places ?? []));
  });
  readPlaces(id, places, who, MOST_MAPS);
  eachStack(rows, (builds, fields) => readFields(id, builds, fields, (stack) => miss(id, builds, stack, now, who), who));
}
function eachStack(rows: Row[], run: (builds: string[], fields: Fields) => void) {
  for (const row of rows) {
    const own = row.LogAttributes ?? row.SpanAttributes ?? {};
    const builds = buildsOf(row, own);
    if (builds.length) for (const fields of [own, ...(row.EventsAttributes ?? [])]) run(builds, fields);
  }
}

/** Stacks that no map was there for, or no time to read it, for the time that a map may take to come. In memory: they are a few minutes old at most. */
type Missed = { project: string; builds: string[]; stack: string; at: number; who: Asks; tries: number };
let missed: Missed[] = [];
const MOST_MISSED = 300;
const WAITS = 60 * 60_000;
/** Of one that a map is there for: a page can name places that no map has, and would be read for ever. */
const MOST_TRIES = 30;
const LONGEST = 20_000;

function miss(project: string, builds: string[], stack: string, now: number, who: Asks) {
  if (stack.length > LONGEST) return;
  const files = stack.split("\n").flatMap((line) => frameOf(line)?.file ?? []);
  if (!files.some((file) => namesOf(file).length) || missed.some((one) => one.stack === stack && one.project === project)) return;
  missed = [...missed.filter(({ at }) => now - at < WAITS), { project, builds, stack, at: now, who, tries: 0 }].slice(-MOST_MISSED);
}

/** What those that waited say, now that a map came or that there is time again. */
export function nowRead(project: string, now = Date.now()) {
  const read: { stack: string; original: string }[] = [];
  // Each map once for all of them, as for those that arrive.
  const placed = new Map(missed.filter((one) => one.project === project).map((one) => [one, placesIn(project, one.builds, one.stack)?.places]));
  const inTime = new Map([...Map.groupBy(placed.keys(), (one) => one.who)].map(([who, all]) => [who, readPlaces(project, all.flatMap((one) => placed.get(one) ?? []), who, MOST_MAPS)]));
  missed = missed.filter((one) => {
    if (one.project !== project) return true;
    const original = originalStack(project, one.builds, one.stack, true, one.who);
    if (original !== one.stack) read.push({ stack: one.stack, original });
    // Its map was read, and does not have it.
    const isKnown = placed.get(one) && (inTime.get(one.who) || ++one.tries >= MOST_TRIES);
    return original === one.stack && !isKnown && now - one.at < WAITS;
  });
  return read;
}
