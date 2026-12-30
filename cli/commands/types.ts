import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { both, isGroup, LOG_TYPES, missing, type Seen, type Shape, shapeIn, typesOf } from "../../server/definitions/log-types.ts";
import { ENDS, Refused } from "../ending.ts";
import { bold, dim, green, told, VIGIE } from "../say.ts";
import { sourcesIn } from "../sources.ts";
import { ask, type Where } from "./definitions.ts";

/** `vigie types`: what the logs of an app carry, as the types of `defineLogRenderer`, in a file that is kept with its definitions. */

type Names = Seen["shape"];
const say = (text = "") => console.log(text);
const shown = (file: string) => relative(process.cwd(), file) || file;
const some = (names: readonly string[]) => `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`;
const sizeOf = (shape: Shape): number => (isGroup(shape) ? Object.values(shape).reduce<number>((sum, one) => sum + sizeOf(one), 0) : 1);

/** Beside the definitions, where the compiler looks already. */
export const typesBeside = (path: string) => join(statSync(path).isDirectory() ? path : dirname(path), LOG_TYPES);
const heldIn = (file: string): Names | undefined => (existsSync(file) ? shapeIn(readFileSync(file, "utf8")) : undefined);
/** The folder of the package that a file is in. */
const appOf = (from: string): string => (existsSync(join(from, "package.json")) || from === dirname(from) ? from : appOf(dirname(from)));
/** The package that an app has the SDK by: with pnpm, the one inside an adapter cannot be named. */
export function sdkOf(folder: string): string {
  const file = join(folder, "package.json");
  const { dependencies, devDependencies } = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { dependencies?: object; devDependencies?: object }) : {};
  const all = { ...devDependencies, ...dependencies };
  const mine = ["@vigiejs/sdk", "@vigiejs/adonis", "@vigiejs/nestjs"].find((name) => Object.hasOwn(all, name));
  const above = dirname(folder);
  return mine ?? (above === folder ? "@vigiejs/sdk" : sdkOf(above));
}
const seen = (where: Where) => ask<Seen>(where, `/api/definitions/seen${where.env ? `?environment=${encodeURIComponent(where.env)}` : ""}`);

export async function types(path: string | undefined, { to, ...where }: Where & { to?: string }): Promise<number> {
  const file = to ? resolve(to) : path ? typesBeside(path) : resolve(LOG_TYPES);
  const { shape, environment, days } = await seen(where).catch((error: unknown) => {
    throw error instanceof Refused && error.status === 404 ? new Refused("That Vigie does not know what logs carry yet. Update it to 2.4 first.", 404) : error;
  });
  if (!Object.keys(shape).length) {
    told({ environment, names: 0 });
    say(`No log of the last ${days} days in ${environment}, so nothing was written. Another one: --env staging`);
    return ENDS.done;
  }
  const was = heldIn(file);
  const [come, gone] = [was ? missing(shape, was) : [], was ? missing(was, shape) : []];
  told({ environment, names: sizeOf(shape), file, new: come, gone, written: !was || come.length + gone.length > 0 });
  if (was && !come.length && !gone.length) {
    say(`${green("✓")} ${shown(file)} says all that your logs carry in ${environment}: ${sizeOf(shape)} names.`);
    return ENDS.done;
  }
  writeFileSync(file, typesOf(shape, days, sdkOf(dirname(file))));
  say(`${green("✓")} ${bold(shown(file))}  ${sizeOf(shape)} names, from what ${environment} sent in the last ${days} days`);
  if (come.length) say(`${green("+")} ${some(come)}`);
  if (gone.length) say(`- ${some(gone)}  ${dim("not sent any more")}`);
  return ENDS.done;
}

/** What an app sends that its file does not say. Nothing when it has no file, or when that Vigie cannot tell. */
export async function older(path: string, where: Where): Promise<string | undefined> {
  const file = typesBeside(path);
  const was = heldIn(file);
  if (!was) return undefined;
  const come = await seen(where).then(({ shape }) => missing(shape, was), () => []);
  return come.length ? `! ${shown(file)} is older than what your app sends: it has no ${some(come)}. ${bold(`${VIGIE} types`)} writes it again.` : undefined;
}

/** Whether anything says what the logs of this app carry: until then, any name passes. */
export const knowsLogs = (path: string) => existsSync(typesBeside(path)) || sourcesIn(appOf(resolve(path))).some((file) => /\binterface\s+LogFields\b/.test(readFileSync(file, "utf8")));

/** While somebody edits: what their own machine sent is added, and nothing is taken away, for it is not all that their app does. */
export async function kept(path: string, where: Where): Promise<void> {
  const file = typesBeside(path);
  const was = heldIn(file);
  if (!was) return;
  const now = await seen(where).then(({ shape }) => shape, () => undefined);
  const come = now ? missing(now, was) : [];
  if (!come.length) return;
  writeFileSync(file, typesOf(both(was, now!) as Names, undefined, sdkOf(dirname(file))));
  say(`${green("+")} ${shown(file)}  ${dim(some(come))}`);
}
