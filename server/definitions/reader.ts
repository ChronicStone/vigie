import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { collect, type Collected, SECTIONS } from "../../sdk/collected.ts";
import { type Definition } from "../../sdk/define.ts";
import * as sdk from "../../sdk/index.ts";
import { type AppJson, type Problem } from "../../sdk/json/index.ts";
import { shared, type Told } from "../../sdk/runtime.ts";
import { nameOf as thingName } from "../../sdk/things.ts";
import * as v1 from "../../sdk/v1.ts";
import { type Comments, commentsOf } from "./comments.ts";
import { standIn } from "./stand-in.ts";

/**
 * Reads the definitions of an app without starting it. Runs in a process of its own: see `load.ts`.
 *
 * Definitions import the app's own models, jobs and errors, and those import what exists only in a started app: a mailer,
 * a database, checked settings. Only names and shapes are read here, so each of those gets a stand-in. The services of
 * Adonis are known to need it. Any other module that fails, or waits for something that never comes, is `missing` the next
 * time. A definition that points at a stand-in is a mistake somebody can act on, and says which import it was.
 */
export type Reading = {
  app: AppJson;
  problems: Problem[];
  /** The file of each React component, by the name of the component. */
  components: Record<string, string>;
  /** The names of your functions: "actions/send-again/run". */
  code: string[];
  files: string[];
  /** Where each definition is written, by kind and name: "alerts/late" is at "vigie/shop.ts:24". */
  places: Record<string, string>;
};
export type Missing = Record<string, string>;
export type Attempt = { reading: Reading } | { stopped: Missing };

/** Definitions may be read where no Vigie package is installed, and both sides must speak the same version. */
const SDK_NAME = "@vigiejs/sdk";
/** Those of the first version. Its definitions are for the folder of the server: here, somebody is told so. */
const FIRST_NAMES = ["@vigiejs/sdk/v1", "@vigie/sdk", "vigie/sdk", "vigie"];
const NEEDS_THE_APP = /[\\/]node_modules[\\/]@adonisjs[\\/][^\\/]+[\\/]build[\\/]services[\\/][^\\/]+\.js$/;
const PACKAGES = `${sep}node_modules${sep}`;
/** Longer than any import takes, and short enough to wait for once. */
const PATIENCE = 4000;

export async function readDefinitions(entry: string, missing: Missing): Promise<Attempt> {
  const app = appOf(entry);
  const files = statSync(entry).isDirectory() ? filesIn(entry) : [entry];
  const progress = { started: new Set<string>(), ended: new Set<string>() };
  plug({ app, files, missing, say: (path, is) => progress[is].add(path) });

  const noted: Noted[] = [];
  shared().note = (definition, stack) => void noted.push({ definition, stack });
  const problems: Problem[] = [];
  const at = (stack: string) => placeIn(stack, files);
  for (const file of files) {
    try {
      await Promise.race([import(file), Bun.sleep(PATIENCE).then(() => Promise.reject(new Error("It waits for something that does not come.")))]);
    } catch (error) {
      const stopped = (await unfinished(progress)).filter((path) => !files.includes(path));
      if (stopped.length) return { stopped: Object.fromEntries(stopped.map((path) => [path, messageOf(error)])) };
      problems.push(problemOf(error, relative(process.cwd(), file), at));
    }
  }
  const { app: defined, code, components, problems: wrong }: Collected = collect();
  const comments = commentsIn([...files, ...noted.map(({ stack }) => writtenIn(stack))]);
  const paths = [...components].map(([name, { used, path }]) => [name, resolve(dirname(writtenIn(noted.findLast(({ definition }) => definition === used)?.stack ?? "") ?? entry), path)]);
  return { reading: { app: { ...defined, comments: saidOf(comments) }, problems: [...problems, ...wrong.map(({ of, ...problem }) => ({ ...problem, at: at(noted.findLast(({ definition }) => definition === of)?.stack ?? "") ?? problem.at }))], code: [...code.keys()], components: Object.fromEntries(paths), files, places: { ...places(noted, at), ...comments.places } } };
}

/** What was defined while the files were read, and the stack at that moment. */
type Noted = { definition: object; stack: string };

/** The comments of these files, and the line of each definition they hold. Events are often written elsewhere than the rest. */
function commentsIn(paths: readonly (string | undefined)[]) {
  const all: Comments = {};
  const places: Record<string, string> = {};
  for (const path of new Set(paths)) if (path) for (const [at, said] of Object.entries(commentsOf(path, readFileSync(path, "utf8")))) {
    all[at] = said;
    places[at] = `${relative(process.cwd(), path)}:${said.line}`;
  }
  return { all, places };
}
const saidOf = ({ all }: { all: Comments }): AppJson["comments"] =>
  Object.fromEntries(Object.entries(all).flatMap(([at, { description, fields }]) => (description || Object.keys(fields).length ? [[at, { ...(description && { description }), ...(Object.keys(fields).length && { fields }) }]] : [])));

/** The file somebody wrote this in: the first of the stack that is on this disk and is not the SDK's own. */
const OURS = join(import.meta.dir, "../../sdk");
const writtenIn = (stack: string) => [...stack.matchAll(/(?:file:\/\/)?(\/[^():\n]+|[A-Z]:\\[^():\n]+):\d+:\d+/g)].map(([, path]) => path!).find((path) => !path.startsWith(OURS) && existsSync(path));

// ── How modules are read ─────────────────────────────────────────────────────────────────────────────────────────────

type Plugged = { app: string; files: readonly string[]; missing: Missing; say(path: string, is: "started" | "ended"): void };
const SAY = "vigie.progress";

function plug({ app, files, missing, say }: Plugged) {
  Object.assign(globalThis, { [Symbol.for(SAY)]: say });
  const legacy = legacyDecorators(join(app, "tsconfig.json"));
  const nameFrom = (path: string) => path.split(PACKAGES).at(-1)!.replace(`${app}${sep}`, "").replace("/build/", "/").replace(/(node_modules.*)\.js$/, "$1");
  Bun.plugin({
    name: "vigie-definitions",
    setup(build) {
      build.module(SDK_NAME, () => ({ exports: { ...sdk }, loader: "object" }));
      for (const name of FIRST_NAMES) build.module(name, () => ({ exports: { ...v1 }, loader: "object" }));
      build.module("vigie:stand-in", () => ({ exports: { standIn }, loader: "object" }));
      build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, ({ path }) => {
        const text = readFileSync(path, "utf8");
        const loader = loaderOf(path);
        if (path in missing || NEEDS_THE_APP.test(path)) return { contents: stoodIn(text, loader, { path, from: nameFrom(path), why: missing[path] }), loader: "js" };
        // As they are, so that a mistake in one is on its own line.
        if (files.includes(path)) return { contents: text, loader };
        // Bun follows a tsconfig only so far, and decorators have two meanings in TypeScript.
        if (!loader.startsWith("ts") || path.includes(PACKAGES)) return { contents: followed(path, text), loader };
        const tsconfig = { compilerOptions: { experimentalDecorators: legacy, jsx: "react-jsx" as const } };
        return { contents: followed(path, new Bun.Transpiler({ loader, target: "bun", tsconfig }).transformSync(text)), loader: "js" };
      });
    },
  });
}

/** Errors do not say which module they stopped: one that waited for a promise is gone from the stack. So each module says it itself. */
function followed(path: string, text: string) {
  const say = (is: "started" | "ended") => `globalThis[Symbol.for("${SAY}")]?.(${JSON.stringify(path)}, "${is}");`;
  const [, shebang = "", code = ""] = /^(#!.*\n)?([\s\S]*)$/.exec(text)!;
  return `${shebang}${say("started")}${code}\n${say("ended")}`;
}

/** The same exports as the file, each of them a stand-in. */
function stoodIn(text: string, loader: Loader, { path, from, why }: { path: string; from: string; why?: string }) {
  const names = new Bun.Transpiler({ loader }).scan(text).exports;
  const lines = names.map((name, i) => `const _${i} = standIn(${JSON.stringify({ name: name === "default" ? nameOf(path) : name, from, why })}); export { _${i} as ${name === "default" ? "default" : JSON.stringify(name)} };`);
  return `import { standIn } from "vigie:stand-in";\n${lines.join("\n")}`;
}
const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.\w+$/, "").replace(/(?:^|[-_.])(\w)/g, (_, letter: string) => letter.toUpperCase());

type Loader = "ts" | "tsx" | "js" | "jsx";
const loaderOf = (path: string): Loader => (path.endsWith("x") ? (path.endsWith(".tsx") ? "tsx" : "jsx") : /\.[cm]?ts$/.test(path) ? "ts" : "js");

function legacyDecorators(path: string): boolean {
  try {
    const { extends: bases = [], compilerOptions } = Bun.JSONC.parse(readFileSync(path, "utf8")) as { extends?: string | string[]; compilerOptions?: { experimentalDecorators?: boolean } };
    if (compilerOptions?.experimentalDecorators !== undefined) return compilerOptions.experimentalDecorators;
    return [bases].flat().some((base) => legacyDecorators(Bun.resolveSync(base, dirname(path))));
  } catch {
    return false;
  }
}

/** The modules that started and never ended. Some may only be on their way, so they get a moment. */
async function unfinished({ started, ended }: { started: Set<string>; ended: Set<string> }) {
  const open = () => [...started].filter((path) => !ended.has(path));
  for (let waited = 0; open().length && waited < 60; waited += 10) await Bun.sleep(10);
  return open();
}

// ── What is said about them ──────────────────────────────────────────────────────────────────────────────────────────

function messageOf(error: unknown): string {
  const { issues } = (error ?? {}) as { issues?: { path?: unknown[]; message?: string }[] };
  if (Array.isArray(issues)) return issues.slice(0, 3).map(({ path = [], message }) => `${path.join(".")}: ${message}`).join(", ");
  return (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
}
/** What Bun throws has more to say than an error has. */
type Thrown = { errors?: Thrown[]; message?: string; specifier?: string; referrer?: string; position?: { line: number } | null; stack?: string; fix?: string };

function problemOf(error: unknown, file: string, at: (stack: string) => string | undefined): Problem {
  const { errors, stack, fix, position, specifier, referrer } = (error ?? {}) as Thrown;
  if (errors?.[0]) return problemOf(errors[0], file, at);
  const says = messageOf(error);
  const place = (stack && at(stack)) || (position ? `${file}:${position.line}` : file);
  const lost = /Cannot find (?:package|module) '([^']+)'/.test(says) && (specifier ?? /'([^']+)'/.exec(says)![1]!);
  if (lost) return { at: referrer && existsSync(referrer) ? importing(referrer, lost) : place, says: `Nothing is found at "${lost}".`, fix: lost.startsWith(".") || lost.startsWith("#") ? "Is the path right?" : `Is it installed? Run your package manager's install first.` };
  const early = /Cannot access '([^']+)' before initialization/.exec(says)?.[1];
  if (early) return { at: place, says: `"${early}" is used before its file has run: two files import each other.`, fix: `Move ${early} to a file that imports nothing of your app, such as events.ts.` };
  return { at: place, says, ...(fix ? { fix } : {}) };
}

/** The line that asks for something. Bun names the file, and not the line. */
function importing(path: string, what: string) {
  const line = readFileSync(path, "utf8").split("\n").findIndex((text) => text.includes(`"${what}"`) || text.includes(`'${what}'`));
  return `${relative(process.cwd(), path)}${line < 0 ? "" : `:${line + 1}`}`;
}

/** The line of a definitions file that is in this stack. */
function placeIn(stack: string, files: readonly string[]) {
  for (const [, file, line] of stack.matchAll(/(?:file:\/\/)?(\/[^():\n]+|[A-Z]:\\[^():\n]+):(\d+):\d+/g)) if (files.includes(file!)) return `${relative(process.cwd(), file!)}:${line}`;
  return undefined;
}

/** The line of each definition, by its section and its name. */
const places = (noted: readonly Noted[], at: (stack: string) => string | undefined) =>
  Object.fromEntries(noted.flatMap(({ definition, stack }) => {
    const [line, name] = [at(stack), placeOf(definition as Told | Definition)];
    return line && name ? [[name, line]] : [];
  }));
function placeOf(one: Told | Definition): string | undefined {
  if ("is" in one) return `events/${one.id}`;
  if (one.vigie === "block") return undefined;
  try {
    return `${SECTIONS[one.vigie as keyof typeof SECTIONS]}/${one.vigie === "event" ? (one.id as { "~vigie": Told })["~vigie"].id : thingName(one.id)}`;
  } catch {
    return undefined;
  }
}

/** Where the app's package.json is. */
function appOf(path: string) {
  for (let folder = path; dirname(folder) !== folder; folder = dirname(folder)) if (existsSync(join(folder, "package.json"))) return folder;
  return dirname(path);
}
function filesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => name !== "node_modules" && !name.startsWith("."))
    .flatMap((each) => (each.isDirectory() ? filesIn(join(folder, each.name)) : /\.(ts|tsx|js|mjs)$/.test(each.name) && !/\.(d|test|spec)\.\w+$/.test(each.name) ? [join(folder, each.name)] : []))
    .toSorted();
}
