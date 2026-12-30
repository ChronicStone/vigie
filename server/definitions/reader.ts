import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collect, type Collected, SECTIONS } from "../../sdk/collected.ts";
import { type Definition } from "../../sdk/define.ts";
import * as sdk from "../../sdk/index.ts";
import { type AppJson, type Problem } from "../../sdk/json/index.ts";
import { shared, type Told } from "../../sdk/runtime.ts";
import { nameOf as thingName } from "../../sdk/things.ts";
import * as v1 from "../../sdk/v1.ts";
import { type Comments, commentsOf } from "./comments.ts";
import { messageOf, modules, Unreadable, wait } from "./modules.ts";

/**
 * Reads the definitions of an app without starting it. Runs in a process of its own: see `load.ts`.
 *
 * Definitions import the app's own models, jobs and errors, and those import what exists only in a started app: a mailer,
 * a database, checked settings. Only names and shapes are read here, so each of those gets a stand-in. The services of
 * Adonis are known to need it, and so does any other module that fails, or waits for something that never comes. A
 * definition that points at a stand-in is a mistake somebody can act on, and says which import it was.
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
  /** What could not be read without starting the app, and what it said. Harmless unless a definition points at it. */
  stoodIn: Record<string, string>;
};

/** Definitions may be read where no Vigie package is installed, and both sides must speak the same version. */
const SDK_NAME = "@vigiejs/sdk";
/** Those of the first version. Its definitions are for the folder of the server: here, somebody is told so. */
const FIRST_NAMES = ["@vigiejs/sdk/v1", "@vigie/sdk", "vigie/sdk", "vigie"];
const NEEDS_THE_APP = /[\\/]node_modules[\\/]@adonisjs[\\/][^\\/]+[\\/]build[\\/]services[\\/][^\\/]+\.js$/;
/** Longer than any import takes, and short enough to wait for once. */
const PATIENCE = 4000;

export async function readDefinitions(entries: string | readonly string[]): Promise<Reading> {
  const [entry, ...more] = [entries].flat() as [string, ...string[]];
  const files = [...new Set([entry, ...more].flatMap((one) => (statSync(one).isDirectory() ? filesIn(one) : [one])))];
  const { load, stoodIn } = modules({ app: appOf(entry), files, own: { [SDK_NAME]: sdk, ...Object.fromEntries(FIRST_NAMES.map((name) => [name, v1])) }, needsTheApp: NEEDS_THE_APP, patience: PATIENCE });

  const noted: Noted[] = [];
  shared().note = (definition, stack) => void noted.push({ definition, stack });
  const problems: Problem[] = [];
  const at = (stack: string) => placeIn(stack, files);
  for (const file of files) {
    try {
      await load(file);
    } catch (error) {
      const problem = problemOf(error, relative(process.cwd(), file), at);
      // One that others import is a problem once.
      if (!problems.some((one) => one.at === problem.at && one.says === problem.says)) problems.push(problem);
    }
  }
  // What an import started may still be on its way.
  await wait(0);
  const { app: defined, code, components, problems: wrong }: Collected = collect();
  const comments = commentsIn([...files, ...noted.map(({ stack }) => writtenIn(stack))]);
  const paths = [...components].map(([name, { used, path }]) => [name, resolve(dirname(writtenIn(noted.findLast(({ definition }) => definition === used)?.stack ?? "") ?? entry), path)]);
  return { app: { ...defined, comments: saidOf(comments) }, problems: [...problems, ...wrong.map(({ of, ...problem }) => ({ ...problem, at: at(noted.findLast(({ definition }) => definition === of)?.stack ?? "") ?? problem.at }))], code: [...code.keys()], components: Object.fromEntries(paths), files, places: { ...places(noted, at), ...comments.places }, stoodIn };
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
const HERE = fileURLToPath(import.meta.url);
const OURS = [HERE, join(dirname(HERE), "../../sdk")];
const writtenIn = (stack: string) => [...stack.matchAll(/(?:file:\/\/)?(\/[^():\n]+|[A-Z]:\\[^():\n]+):\d+:\d+/g)].map(([, path]) => path!).find((path) => !OURS.some((ours) => path.startsWith(ours)) && existsSync(path));

// ── What is said about them ──────────────────────────────────────────────────────────────────────────────────────────

function problemOf(error: unknown, file: string, at: (stack: string) => string | undefined): Problem {
  if (error instanceof Unreadable) {
    const { message: says, path, line, asked } = error;
    const place = `${relative(process.cwd(), path)}:${line}`;
    if (!asked) return { at: place, says };
    return { at: place, says: `Nothing is found at "${asked}".`, fix: /^[.#/]/.test(asked) ? "Is the path right?" : `Is it installed? Run your package manager's install first.` };
  }
  const { stack, fix } = (error ?? {}) as { stack?: string; fix?: string };
  const says = messageOf(error);
  const place = (stack && at(stack)) || file;
  const early = /^Cannot access '([^']+)' before initialization/.exec(says)?.[1];
  if (early) return { at: place, says: `"${early}" is used before its file has run: two files import each other.`, fix: `Move ${early} to a file that imports nothing of your app, such as events.ts.` };
  return { at: place, says, ...(fix ? { fix } : {}) };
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
