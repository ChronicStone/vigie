/**
 * Reads the modules of an app, without starting the app. The files of the app are TypeScript, so they are turned into
 * scripts here, each on the lines it was written on. Packages are left to the runtime. A module that throws, or waits for
 * something that never comes, is a stand-in: whoever imports it goes on. The same on Node, Bun and Deno.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { parse } from "@babel/parser";
import { transform } from "sucrase";
import { resolved } from "./resolving.ts";
import { standIn } from "./stand-in.ts";

type Exports = Record<string, unknown>;
type Module = { exports: Exports; done: boolean; ended: Promise<unknown>; /** Why it could not be read, when nothing stands in for it. */ failed?: unknown };
/** Something to fix in the app's own files: it is told, and never stood in for. */
export class Unreadable extends Error {
  constructor(
    message: string,
    /** Where it is written. */
    readonly path: string,
    readonly line: number,
    readonly asked?: string,
  ) {
    super(message);
  }
}

export type Reader = {
  /** The folder of the app's package.json. */
  app: string;
  /** The files that hold definitions. A mistake in one is told, and never stood in for. */
  files: readonly string[];
  /** Packages that this program brings itself, by name. */
  own: Readonly<Record<string, object>>;
  /** Services that only a started app has. */
  needsTheApp: RegExp;
  /** How long a module may take, in milliseconds. */
  patience: number;
};

const PACKAGES = `${sep}node_modules${sep}`;
/** What a component draws with. It is drawn elsewhere, with the React that comes with it when the app has none. */
const DRAWS = /^react(?:-dom)?(?:\/|$)/;
const IS_TYPED = /\.[cm]?tsx?$/;
/** Ours are read as the app's files are, so that they find the SDK of this program and not another copy. */
const OURS = /[\\/]node_modules[\\/]@vigiejs[\\/]/;

export const messageOf = (error: unknown): string => {
  const { issues } = (error ?? {}) as { issues?: { path?: unknown[]; message?: string }[] };
  if (Array.isArray(issues)) return issues.slice(0, 3).map(({ path = [], message }) => `${path.join(".")}: ${message}`).join(", ");
  return (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
};
export const wait = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms));
const inTime = <T>(run: Promise<T>, ms: number) => {
  let late: ReturnType<typeof setTimeout>;
  return Promise.race([run, new Promise<never>((_, reject) => void (late = setTimeout(() => reject(new Error("It waits for something that does not come.")), ms)))]).finally(() => clearTimeout(late));
};

export function modules({ app, files, own, needsTheApp, patience }: Reader) {
  const known = new Map<string, Module>();
  /** What could not be read, and what it said. */
  const stoodIn: Record<string, string> = {};
  const nameFrom = (path: string) => path.split(PACKAGES).at(-1)!.replace(`${app}${sep}`, "").replace("/build/", "/").replace(/(node_modules.*)\.js$/, "$1");

  /** Every name that is asked of it is a stand-in. Those the file says it exports can be listed too. */
  function standing(path: string, names: readonly string[], why?: string): Exports {
    const from = nameFrom(path);
    const made = new Map<string, object>();
    const give = (name: string) => made.get(name) ?? made.set(name, standIn({ name: name === "default" ? called(path) : name, from, ...(why && { why }) })).get(name)!;
    const target: Exports = Object.defineProperty({}, "__esModule", { value: true });
    for (const name of names) Object.defineProperty(target, name, { enumerable: true, configurable: true, get: () => give(name) });
    // `then` would make a promise of it.
    // Without a list, it has whatever is asked of it.
    return new Proxy(target, { has: (its, key) => key in its || (!names.length && typeof key === "string"), get: (its, key) => (key === "__esModule" ? true : typeof key === "symbol" || key === "then" ? Reflect.get(its, key) : give(key)) });
  }

  /** Reads a module once. One that is still being read, because two import each other, is given as far as it is. */
  async function load(path: string): Promise<Module> {
    const already = known.get(path);
    if (already?.failed) throw already.failed;
    if (already) return already;
    const module: Module = { exports: {}, done: false, ended: Promise.resolve() };
    known.set(path, module);
    const written = !path.includes(PACKAGES) || IS_TYPED.test(path) || OURS.test(path);
    module.ended = (async () => {
      if (needsTheApp.test(path)) module.exports = standing(path, []);
      else if (path.endsWith(".json")) module.exports = asObject(JSON.parse(readFileSync(path, "utf8")));
      else if (written && /\.[cm]?[jt]sx?$/.test(path)) await run(path, module);
      else if (written) module.exports = standing(path, [], "It is not code.");
      else
        module.exports = await inTime(import(pathToFileURL(path).href).then(asModule), patience).catch((error: unknown) => {
          stoodIn[path] = messageOf(error);
          return standing(path, [], stoodIn[path]);
        });
      module.done = true;
    })();
    try {
      await module.ended;
    } catch (error) {
      module.failed = error;
      throw error;
    }
    return module;
  }

  async function find(asked: string, from: string): Promise<Module> {
    if (Object.hasOwn(own, asked)) return brought(own[asked] as Exports);
    const path = resolved(asked, from);
    if (!path && DRAWS.test(asked)) return { exports: standing(asked, []), done: true, ended: Promise.resolve() };
    if (!path) throw new Unreadable(`Cannot find module '${asked}'`, from, 0, asked);
    if (/^\w+:/.test(path) && !/^[A-Z]:\\/i.test(path)) return brought((await import(path)) as Exports);
    return load(path);
  }

  async function run(path: string, module: Module) {
    const defines = files.includes(path);
    let names: readonly string[] = [];
    try {
      const { code, imports, exports, isModule } = scripted(path, readFileSync(path, "utf8"));
      names = exports;
      if (isModule) Object.defineProperty(module.exports, "__esModule", { value: true });
      const found = new Map<string, unknown>();
      for (const { asked, line, takes } of imports) {
        const dependency = await find(asked, path).catch((error: unknown) => {
          throw error instanceof Unreadable && error.path === path && !error.line ? new Unreadable(error.message, path, line, asked) : error;
        });
        found.set(asked, seen(dependency, { asked, takes, strict: defines }));
      }
      const file = pathToFileURL(path).href;
      const nodes = createRequire(path);
      const its = { exports: module.exports as unknown };
      const before = its.exports;
      const meta = { url: file, filename: path, dirname: dirname(path), dir: dirname(path), path, main: false, env: process.env, resolve: (asked: string) => pathToFileURL(resolved(asked, path) ?? asked).href };
      const later = async (asked: string) => {
        const dependency = await find(asked, path);
        await dependency.ended;
        return dependency.exports;
      };
      const start = new vm.Script(code, { filename: path }).runInThisContext() as (...given: unknown[]) => Promise<void>;
      const ran = start(before, its, (asked: string) => (found.has(asked) ? found.get(asked) : nodes(asked)), later, meta, path, dirname(path));
      await inTime(ran, patience);
      if (its.exports !== before) module.exports = asObject(its.exports);
    } catch (error) {
      if (defines || error instanceof Unreadable) throw error;
      stoodIn[path] = messageOf(error);
      module.exports = standing(path, names, stoodIn[path]);
    }
  }
  return { load: async (path: string) => void (await load(path)), stoodIn };
}

/** What an importer sees of a module: a name that is not there yet, or not at all, is said, as an `import` does. */
function seen(module: Module, { asked, takes, strict }: { asked: string; takes: readonly string[]; strict: boolean }): unknown {
  if (module.done && !strict) return module.exports;
  return new Proxy(module.exports, {
    get(its, key) {
      const from = module.done ? module.exports : its;
      if (typeof key === "string" && takes.includes(key) && !(key in from)) throw new Error(module.done ? `"${key}" is not something that "${asked}" exports.` : `Cannot access '${key}' before initialization`);
      return Reflect.get(from, key) as unknown;
    },
  });
}
/** A module of the runtime, in the words that a script turned from TypeScript reads. */
const asModule = (its: Exports): Exports => Object.defineProperties({}, { __esModule: { value: true }, ...Object.fromEntries(Object.keys(its).map((name) => [name, { enumerable: true, get: () => its[name] }])) });
const brought = (its: Exports): Module => ({ exports: asModule(its), done: true, ended: Promise.resolve() });
const asObject = (value: unknown): Exports => ((typeof value === "object" && value) || typeof value === "function" ? ({ ...(value as object), default: value, __esModule: true } as Exports) : { default: value, __esModule: true });

const called = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.\w+$/, "").replace(/(?:^|[-_.])(\w)/g, (_, letter: string) => letter.toUpperCase());

type Node = { type: string; start: number; end: number; loc: { start: { line: number } } } & Record<string, any>;
type Import = { asked: string; line: number; takes: string[] };

/**
 * The file as a function that a script can hold. Only names and shapes are read from an app, so its decorators are left
 * out, and what only they need is never loaded.
 */
function scripted(path: string, text: string) {
  const typed = IS_TYPED.test(path);
  const jsx = path.endsWith("x") || !typed;
  let tree: Node;
  try {
    tree = parse(text, { sourceType: "unambiguous", createImportExpressions: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins: ["decorators", "decoratorAutoAccessors", "explicitResourceManagement", ...(jsx ? ["jsx" as const] : []), ...(typed ? ["typescript" as const] : [])] }).program as unknown as Node;
  } catch (error) {
    const { message, loc } = error as Error & { loc?: { line: number } };
    throw new Unreadable(message.split("\n")[0]!.replace(/ \(\d+:\d+\)$/, ""), path, loc?.line ?? 1);
  }
  const changes: { start: number; end: number; text: string }[] = [];
  const imports = new Map<string, Import>();
  const ask = (source: Node, takes: string[] = []) => {
    const asked = String(source.value);
    const one = imports.get(asked) ?? { asked, line: source.loc.start.line, takes: [] };
    one.takes.push(...takes);
    imports.set(asked, one);
  };
  const exported: string[] = [];
  for (const each of tree.body as Node[]) {
    if (each.type === "ImportDeclaration") ask(each.source as Node, (each.specifiers as Node[]).flatMap((one) => (one.type === "ImportSpecifier" ? [String(one.imported.name ?? one.imported.value)] : one.type === "ImportDefaultSpecifier" ? ["default"] : [])));
    else if (each.type === "ExportAllDeclaration") ask(each.source as Node);
    else if (each.type === "TSImportEqualsDeclaration" && each.moduleReference.type === "TSExternalModuleReference") ask(each.moduleReference.expression as Node);
    else if (each.type === "ExportDefaultDeclaration") exported.push("default");
    else if (each.type === "ExportNamedDeclaration" && each.exportKind !== "type") {
      if (each.source) ask(each.source as Node);
      exported.push(...(each.specifiers as Node[]).map((one) => String(one.exported.name ?? one.exported.value)), ...named(each.declaration as Node | null));
    }
  }
  (function visit(node: unknown) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null || typeof (node as Node).type !== "string") return;
    const here = node as Node;
    // As many lines as before, so that whatever comes after is still where it was.
    if (here.type === "Decorator") return void changes.push({ start: here.start, end: here.end, text: text.slice(here.start, here.end).replace(/[^\n]/g, " ") });
    if (here.type === "MetaProperty" && here.meta.name === "import") return void changes.push({ start: here.start, end: here.end, text: "__vigie_meta" });
    if (here.type === "ImportExpression") changes.push({ start: here.start, end: here.start + "import".length, text: "__vigie_import" });
    for (const [key, value] of Object.entries(here)) if (key !== "loc" && typeof value === "object") visit(value);
  })(tree);
  let ready = text.replace(/^#!/, "//");
  for (const { start, end, text: other } of changes.toSorted((a, b) => b.start - a.start)) ready = ready.slice(0, start) + other + ready.slice(end);
  const { code } = transform(ready, { transforms: [...(typed ? (["typescript"] as const) : []), ...(jsx ? (["jsx"] as const) : []), "imports"], jsxRuntime: "automatic", production: true, preserveDynamicImport: true, filePath: path });
  // An import of nothing but types is gone by now.
  const kept = new Set([...code.matchAll(/\brequire\((["'])(.+?)\1\)/g)].map(([, , asked]) => asked!));
  if (kept.has("react/jsx-runtime") && !imports.has("react/jsx-runtime")) imports.set("react/jsx-runtime", { asked: "react/jsx-runtime", line: 1, takes: [] });
  return {
    code: `(async function (exports, module, require, __vigie_import, __vigie_meta, __filename, __dirname) { ${code}\n})`,
    imports: [...imports.values()].filter(({ asked }) => kept.has(asked)),
    exports: exported,
    isModule: tree.sourceType === "module",
  };
}
/** The names that `export const { a, b: [c] } = …`, or a function, or a class makes. */
function named(node: Node | null): string[] {
  if (!node) return [];
  if (node.type === "VariableDeclaration") return (node.declarations as Node[]).flatMap(({ id }) => bound(id as Node));
  return node.id && !/^TS(?!Enum)/.test(node.type) ? [String(node.id.name)] : [];
}
function bound(node: Node | null): string[] {
  if (!node) return [];
  if (node.type === "Identifier") return [String(node.name)];
  if (node.type === "ObjectPattern") return (node.properties as Node[]).flatMap((each) => bound((each.type === "RestElement" ? each.argument : each.value) as Node));
  if (node.type === "ArrayPattern") return (node.elements as (Node | null)[]).flatMap(bound);
  return bound((node.left ?? node.argument ?? null) as Node | null);
}
