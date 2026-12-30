/** Which file an import means: Node's own rules, and what TypeScript adds to them. The same on Node, Bun and Deno. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseExpression } from "@babel/parser";

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const ENDINGS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
/** What a file is called once TypeScript has compiled it: "./order.js" is order.ts, here. */
const WRITTEN: Record<string, readonly string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

/** The file at this path, however much of its name was left out. */
function fileAt(path: string): string | undefined {
  if (isFile(path)) return path;
  const [, stem, ending] = /^(.*)(\.[cm]?jsx?)$/s.exec(path) ?? [];
  const tries = [...(WRITTEN[ending ?? ""] ?? []).map((each) => stem + each), ...ENDINGS.map((each) => path + each), ...ENDINGS.map((each) => join(path, `index${each}`))];
  return tries.find(isFile);
}

type Manifest = { name?: string; main?: string; module?: string; exports?: unknown; imports?: Record<string, unknown> };
const manifests = new Map<string, Manifest | undefined>();
function manifestIn(folder: string): Manifest | undefined {
  if (!manifests.has(folder)) {
    const path = join(folder, "package.json");
    manifests.set(folder, isFile(path) ? (JSON.parse(readFileSync(path, "utf8")) as Manifest) : undefined);
  }
  return manifests.get(folder);
}
function* above(folder: string) {
  for (let at = folder; ; at = dirname(at)) {
    yield at;
    if (dirname(at) === at) return;
  }
}

const CONDITIONS = new Set(["node", "import", "module-sync", "default", ...("Bun" in globalThis ? ["bun"] : []), ...("Deno" in globalThis ? ["deno"] : [])]);
/** What `exports` and `imports` may point at: a path, the first that applies, or the first that is there. */
function chosen(target: unknown, rest: string, folder: string): string | undefined {
  if (typeof target === "string") {
    const filled = target.replaceAll("*", rest);
    return filled.startsWith(".") ? fileAt(join(folder, filled)) : packaged(filled, folder);
  }
  const options = Array.isArray(target) ? target : typeof target === "object" && target ? Object.entries(target).filter(([condition]) => CONDITIONS.has(condition)).map(([, value]) => value as unknown) : [];
  for (const option of options) {
    const found = chosen(option, rest, folder);
    if (found) return found;
  }
  return undefined;
}
/** The longest pattern wins, as in Node: "./jobs/*" before "./*". */
function mapped(table: Record<string, unknown>, asked: string, folder: string): string | undefined {
  if (asked in table && !asked.includes("*")) return chosen(table[asked], "", folder);
  const fits = Object.keys(table).flatMap((key) => {
    const [before, after] = key.split("*") as [string, string?];
    return after !== undefined && asked.startsWith(before) && asked.endsWith(after) && asked.length >= before.length + after.length ? [{ key, before, after }] : [];
  });
  const best = fits.toSorted((a, b) => b.before.length - a.before.length)[0];
  return best && chosen(table[best.key], asked.slice(best.before.length, asked.length - best.after.length), folder);
}

function within(folder: string, inside: string): string | undefined {
  const { exports, module, main } = manifestIn(folder) ?? {};
  if (exports) {
    const table = typeof exports === "object" && !Array.isArray(exports) && Object.keys(exports).every((key) => key.startsWith(".")) ? (exports as Record<string, unknown>) : { ".": exports };
    return mapped(table, `.${inside}`, folder);
  }
  return inside ? fileAt(join(folder, inside)) : (main && fileAt(join(folder, main))) || (module && fileAt(join(folder, module))) || fileAt(join(folder, "index"));
}
function packaged(asked: string, from: string): string | undefined {
  const [, name, inside = ""] = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/s.exec(asked) ?? [];
  if (!name) return undefined;
  for (const folder of above(from)) {
    // A package may ask for itself by its name.
    if (manifestIn(folder)?.name === name && manifestIn(folder)?.exports) return within(folder, inside);
    const at = join(folder, "node_modules", name);
    if (existsSync(at)) return within(realpathSync(at), inside);
  }
  return undefined;
}

type Paths = { base: string; paths: Record<string, readonly string[]>; bare?: string };
const configs = new Map<string, Paths | undefined>();
/** `paths` and `baseUrl` of a tsconfig, its own before those it extends. A tsconfig has comments, and commas at the end. */
function pathsOf(file: string): Paths | undefined {
  if (configs.has(file)) return configs.get(file);
  configs.set(file, undefined);
  let found: Paths | undefined;
  try {
    const { compilerOptions = {}, extends: bases = [], references = [] } = literal(parseExpression(readFileSync(file, "utf8")) as Literal) as { compilerOptions?: { paths?: Paths["paths"]; baseUrl?: string }; extends?: string | string[]; references?: { path: string }[] };
    const { paths, baseUrl } = compilerOptions;
    const folder = dirname(file);
    if (paths || baseUrl) found = { base: resolve(folder, baseUrl ?? "."), paths: paths ?? {}, ...(baseUrl && { bare: resolve(folder, baseUrl) }) };
    const others = [bases].flat().map((base) => (base.startsWith(".") || base.startsWith("/") ? (fileAt(resolve(folder, base)) ?? resolve(folder, `${base}.json`)) : packaged(base, folder)));
    // The one at the top of an app often only names the others.
    const named = references.map(({ path }) => resolve(folder, path)).map((path) => (isFile(path) ? path : join(path, "tsconfig.json")));
    for (const other of [...others.toReversed(), ...named]) if (!found?.paths && other) found = pathsOf(other);
  } catch {
    // An app is not refused for its tsconfig.
  }
  configs.set(file, found);
  return found;
}
type Literal = { type: string; value?: unknown; properties?: { key: { name?: string; value?: string }; value: Literal }[]; elements?: Literal[] };
const literal = ({ type, value, properties, elements }: Literal): unknown =>
  type === "ObjectExpression" ? Object.fromEntries(properties!.map(({ key, value: each }) => [key.name ?? key.value, literal(each)])) : type === "ArrayExpression" ? elements!.map(literal) : type === "NullLiteral" ? null : value;

function aliased(asked: string, from: string): string | undefined {
  const file = [...above(from)].map((folder) => join(folder, "tsconfig.json")).find(isFile);
  const config = file && pathsOf(file);
  if (!config) return undefined;
  const { base, paths, bare } = config;
  return mapped(Object.fromEntries(Object.entries(paths).map(([key, targets]) => [key, targets.map((target) => (target.startsWith(".") ? target : `./${target}`))])), asked, base) ?? (bare && fileAt(join(bare, asked)));
}

/** The file that an import means, "node:fs" as it is, or nothing. */
export function resolved(asked: string, from: string): string | undefined {
  if (isBuiltin(asked) || asked.startsWith("bun:")) return asked.includes(":") ? asked : `node:${asked}`;
  const folder = dirname(from);
  const found = asked.startsWith("file:") ? fileAt(new URL(asked).pathname) : /^\.{0,2}\//.test(asked) || asked === "." || asked === ".." ? fileAt(resolve(folder, asked)) : asked.startsWith("#") ? (imported(asked, folder) ?? aliased(asked, folder)) : (aliased(asked, folder) ?? packaged(asked, folder));
  return found && realpathSync(found);
}
function imported(asked: string, from: string) {
  const folder = [...above(from)].find((each) => manifestIn(each));
  return folder && mapped(manifestIn(folder)!.imports ?? {}, asked, folder);
}
