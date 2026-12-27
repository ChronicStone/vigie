import { builtin } from "./builtin.ts";

/**
 * Errors that say the files of the app and not those of its build, when the build has its source maps beside it. Nothing
 * is sent to Vigie for that, and no request waits for it.
 */
type Found = { originalSource?: string; originalLine?: number; originalColumn?: number };
type Reader = { findEntry(line: number, column: number): Found };
type Node = { SourceMap?: new (payload: never) => Reader; setSourceMapsSupport?: (enabled: boolean, options: { nodeModules: boolean; generatedCode: boolean }) => void };
const parts = () => (builtin("node:module") ?? {}) as unknown as Node;

/**
 * Node does it by itself once it is told to, for the files that are loaded after that. For an app that loads its own code
 * later than this, as Adonis does.
 */
export function readOwnFiles() {
  try {
    parts().setSourceMapsSupport?.(true, { nodeModules: false, generatedCode: false });
  } catch {
    // Bun, which does it without being asked.
  }
}

/** A stack ends after ten calls, unless the app says otherwise. */
const USUAL = 10;
const DEEP = 30;
/** A database client, with what follows its queries, makes more than ten calls: without this no line of the stack is of the app. */
export function deepStacks() {
  if (Error.stackTraceLimit === USUAL) Error.stackTraceLimit = DEEP;
}

const FRAME = /(\(|at (?:async )?)((?:file:\/\/)?[^()\s]+\.[cm]?js):(\d+):(\d+)/g;
/** A map this large is of a whole app in one file. Reading it takes a tenth of a second, once. */
const MOST_MAPS = 200;
const maps = new Map<string, Reader | null>();

function mapOf(file: string): Reader | null {
  const known = maps.get(file);
  if (known !== undefined) return known;
  let map: Reader | null = null;
  try {
    const [files, { SourceMap }] = [builtin("node:fs"), parts()];
    if (SourceMap && files?.existsSync(`${file}.map`)) map = new SourceMap(JSON.parse(files.readFileSync(`${file}.map`, "utf8")) as never);
  } catch {
    // A map that is broken says nothing.
  }
  if (maps.size >= MOST_MAPS) maps.delete(maps.keys().next().value!);
  maps.set(file, map);
  return map;
}

/** The same stack, in the files that people wrote. */
export function inOwnFiles(stack: string) {
  const pathOf = builtin("node:url")?.fileURLToPath;
  if (!pathOf) return stack;
  return stack.replace(FRAME, (all: string, before: string, built: string, line: string, column: string) => {
    if (built.includes("node_modules")) return all;
    const file = built.startsWith("file:") ? pathOf(built) : built;
    const { originalSource, originalLine, originalColumn } = mapOf(file)?.findEntry(Number(line) - 1, Number(column) - 1) ?? {};
    if (!originalSource || originalLine === undefined) return all;
    // Webpack names a file from the folder it was run in: `webpack://shop/./src/cart.ts`.
    const packed = /^(?:webpack|turbopack):\/\/[^/]*\/(?:\.\/)?(.+)$/.exec(originalSource)?.[1];
    if (packed) return `${before}${packed}:${originalLine + 1}:${(originalColumn ?? 0) + 1}`;
    const source = /^[a-z][a-z0-9+.-]*:/i.test(originalSource) ? originalSource : pathOf(new URL(originalSource, `file://${file}`));
    return `${before}${source}:${originalLine + 1}:${(originalColumn ?? 0) + 1}`;
  });
}

const STACK = /(?:^|\.)(?:stack|stacktrace)$/;
/** Each stack of an event that is about to leave. The event is a copy of what the app wrote. */
export function stacksInOwnFiles<Of>(event: Of, depth = 0): Of {
  if (!event || typeof event !== "object" || depth > 4) return event;
  for (const [name, value] of Object.entries(event)) {
    if (typeof value === "string" && STACK.test(name)) {
      try {
        (event as Record<string, unknown>)[name] = inOwnFiles(value);
      } catch {
        // What cannot be written to stays as it is.
      }
    } else if (value && typeof value === "object") stacksInOwnFiles(value, depth + 1);
  }
  return event;
}
