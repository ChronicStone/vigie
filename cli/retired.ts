/** What the packages of Vigie still give and version 3 will not: where an app uses it, and what to write instead. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const OWN_LOGGER = "the logger of your app, or `set` of a vigie.context";
/** Of the packages of Adonis and Nest: each name, and what takes its place. */
const RETIRED: Record<string, string> = { __proto__: null as never, useLogger: OWN_LOGGER, getActiveLogger: OWN_LOGGER, runWithEvent: "vigie.run(name, work)", log: OWN_LOGGER };
const FROM = /import\s*\{([^}]*)\}\s*from\s*["']@vigiejs\/(?:adonis|nestjs)(?:\/services\/main)?["']/g;
const OF_CONTEXT = /\b(?:ctx|context)\.log\b/g;
/** `store({ request, log }: HttpContext)`, as the docs of 2.3 had it. */
const OUT_OF_CONTEXT = /\{([^{}]*)\}\s*:\s*HttpContext\b/g;
/** `runJob(about, async ({ skip, log }) => …)`. */
const OUT_OF_JOB = /\brunJob\([\s\S]{0,600}?\(\s*\{([^{}]*)\}\s*\)\s*=>/g;
const SKIPPED = /(?:^|\/)(?:node_modules|build|dist|tmp|coverage|\.[^/]+)(?:\/|$)/;

export type Retired = { name: string; instead: string; times: number; files: string[] };
/** Each name that a text takes from us, as the text calls it, and how often it is used. */
export function retiredIn(text: string): Record<string, number> {
  const times: Record<string, number> = {};
  for (const [whole, names] of text.matchAll(FROM))
    for (const each of names!.split(",")) {
      const [name = "", called = name] = each.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (!RETIRED[name]) continue;
      const uses = text.replace(whole, "").match(new RegExp(`(?<![.\\w$])${called.replaceAll("$", "\\$")}(?![\\w$])`, "g"))?.length ?? 0;
      times[name] = (times[name] ?? 0) + Math.max(1, uses);
    }
  return times;
}
/** How often a text writes on the `log` that it takes out of what we hand it. */
function takenIn(text: string, from: RegExp): number {
  const names = new Set<string>();
  for (const [, inside] of text.matchAll(from))
    for (const each of inside!.split(",")) {
      const [name, called = "log"] = each.split(":").map((word) => word.trim());
      if (name === "log") names.add(called);
    }
  let times = 0;
  for (const name of names) times += Math.max(1, text.match(new RegExp(`(?<![.\\w$])${name.replaceAll("$", "\\$")}\\.`, "g"))?.length ?? 0);
  return times;
}
/** In the code of an app: `folder` is where its package.json is. */
export function retired(folder: string): Retired[] {
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
  const has = (name: string) => Boolean(manifest.dependencies?.[name] ?? manifest.devDependencies?.[name]);
  if (!has("@vigiejs/adonis") && !has("@vigiejs/nestjs")) return [];
  const all = new Map<string, Retired>();
  const add = (name: string, instead: string, times: number, file: string) => {
    const one = all.get(name) ?? { name, instead, times: 0, files: [] };
    all.set(name, { ...one, times: one.times + times, files: [...one.files, file] });
  };
  for (const file of filesOf(folder)) {
    const text = readFileSync(file, "utf8");
    const where = relative(folder, file);
    for (const [name, times] of Object.entries(retiredIn(text))) add(name, RETIRED[name]!, times, where);
    const own = has("@vigiejs/adonis") ? (text.match(OF_CONTEXT)?.length ?? 0) + takenIn(text, OUT_OF_CONTEXT) : 0;
    if (own) add("ctx.log", OWN_LOGGER, own, where);
    const ofJob = text.includes("@vigiejs/") ? takenIn(text, OUT_OF_JOB) : 0;
    if (ofJob) add("log of runJob", OWN_LOGGER, ofJob, where);
  }
  return [...all.values()].toSorted((one, other) => other.times - one.times);
}
function filesOf(folder: string, inside = ""): string[] {
  return readdirSync(join(folder, inside), { withFileTypes: true }).toSorted((one, other) => (one.name < other.name ? -1 : 1)).flatMap((entry) => {
    const path = inside ? `${inside}/${entry.name}` : entry.name;
    if (SKIPPED.test(path)) return [];
    if (entry.isDirectory()) return filesOf(folder, path);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [join(folder, path)] : [];
  });
}
