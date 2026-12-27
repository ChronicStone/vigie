import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { type Stays, type Written } from "../../server/definitions/as-code.ts";
import { bold, dim, green, red, VIGIE } from "../say.ts";
import { reasons } from "./definitions.ts";

const FIRST = /\bdefine(Alert|Monitor|Dashboard|Catalog|Redactor|StatusPage|Renderer|Page|Process|Tool|View|Channel|Enricher|HealthRule|Identity|Slo|Rule|LogRenderer|ErrorRenderer)\(/;
/** Whether these are definitions of the first version of Vigie. */
export const usesFirstVersion = (files: readonly string[]) => files.some((file) => FIRST.test(readFileSync(file, "utf8")));

/** What each of the others needs from a person, since only they know their code. */
const BY_HAND = {
  pages: "Its blocks read SQL. A dashboard made on its page asks questions.",
  dashboards: "Its charts read SQL. The new ones are made on their page.",
  renderers: "Add what it shows to the page itself: vigie.job(YourJob, { title, columns }).",
  errorRenderers: "Say it of the error: vigie.error(YourError, { why, fix }).",
  tools: "Agents read everything by themselves. For something that changes your app: vigie.action().",
  views: "Nothing new replaces it.",
  statusPages: "It goes on from here. A new one is made on its page.",
  channels: "It runs code of its own when it sends.",
  enrichers: "It runs code on each event.",
  healthRules: "Nothing new replaces it.",
  identities: "It reads your people. Nothing new replaces it.",
} as const;

const [SHARES, LIMITS] = ["Shares to keep", "Limits inside each request"];
export type Upgraded = { code: string; written: number; groups: { title: string; count: number }[]; /** Objectives and rules that are alerts now: what a page made on them goes on. */ carried: string[]; stays: (Stays & { file?: string })[]; /** Files that hold nothing else, so they can be deleted once the new ones are live. */ done: string[]; failed: { file: string; error: string }[] };

/** Definitions of the first version, as one file of the second. Nothing is changed where they are. */
export async function upgraded(folder: string, project = "app"): Promise<Upgraded> {
  process.env.VIGIE_DEFINITIONS = resolve(folder);
  const [{ loadExtensions }, { config }, code] = await Promise.all([import("../../server/extensions/index.ts"), import("../../server/config.ts"), import("../../server/definitions/as-code.ts")]);
  config.definitionsDir = resolve(folder);
  const found = await loadExtensions();
  const stays: Upgraded["stays"] = [];
  const kept = new Set<string>();
  const group = <T extends object>(title: string, all: readonly T[], write: (one: T) => Written | Stays) => {
    const said = all.flatMap((one) => {
      const made = write(one);
      if (code.isWritten(made)) return [made];
      const file = "file" in one ? String(one.file) : undefined;
      stays.push({ ...made, file });
      if (file) kept.add(file);
      return [];
    });
    return { title, all: said };
  };

  const { providers, slos = [], rules = [], tasks, retryLadder } = found.catalog;
  const masks = found.redactors.filter(({ name, keys, mask, file }) => {
    if (!keys && !mask) return true;
    stays.push({ id: name, why: keys ? "It finds the names of fields with an expression. List them: vigie.project(…, { redact: { attributes } })." : "It writes a mask of its own.", file });
    kept.add(file);
    return false;
  });
  const paths = masks.flatMap((one) => one.paths ?? []);
  const about = { ...(Object.keys(providers).length && { names: { ...providers } }), ...(paths.length && { redact: { paths } }) };
  const one: Written[] = Object.keys(about).length ? [{ id: project, uses: [], code: `vigie.project(${code.text(project)}, ${code.object(about, "")});` }] : [];
  const groups = [
    { title: "The words people use, and what is never stored", all: one },
    { title: "Entities that flows follow", all: code.thingsAsCode(found.processes) },
    group("Flows", found.processes, (process) => code.processAsCode(process, found.processes)),
    group("Addresses that are checked", found.monitors, code.probeAsCode),
    group("Alerts", found.alerts, (alert) => code.alertAsCode({ id: alert.id, name: alert.name, rule: alert })),
    group(SHARES, slos, code.sloAsCode),
    group(LIMITS, rules, code.ruleAsCode),
  ];
  if (Object.keys(tasks).length || retryLadder?.length) stays.push({ id: "jobs of the catalogue", why: "The switch, the concurrency and the file of a job are said there only. For a clock: vigie.job(YourJob, { every: \"5m\" })." });
  for (const [kind, why] of Object.entries(BY_HAND)) {
    for (const each of found[kind as keyof typeof BY_HAND] as readonly { id?: string; name?: string; file: string }[]) {
      stays.push({ id: each.id ?? each.name ?? basename(each.file), why, file: each.file });
      kept.add(each.file);
    }
  }
  const whole = found.loaded.filter(({ ok, kind, file, label }) => ok && kind !== "helper" && !/catalog/i.test(label) && !kept.has(file)).map(({ file }) => file);
  const near = relative(process.cwd(), resolve(folder));
  const head = `// Written by "vigie upgrade" from ${near.startsWith("..") ? resolve(folder) : near || "."}. It is yours now.\n// A job in quotes can become its class: SendReceipt in the place of job("receipts.email").`;
  const moved = new Set(groups.filter(({ title }) => title === SHARES || title === LIMITS).flatMap(({ all }) => all.map(({ id }) => id)));
  return {
    carried: [...moved],
    code: code.fileOf(groups, head),
    written: groups.reduce((sum, { all }) => sum + all.length, 0),
    groups: groups.map(({ title, all }) => ({ title, count: all.length })).filter(({ count }) => count),
    stays,
    done: whole,
    failed: found.loaded.filter(({ ok }) => !ok).map(({ file, error = "" }) => ({ file, error })),
  };
}

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** `vigie upgrade [folder] --to vigie/from-v1.ts` */
export async function upgrade(folder = process.env.VIGIE_DEFINITIONS ?? "definitions", to = "vigie/from-v1.ts"): Promise<number> {
  if (!existsSync(folder)) throw new Error(`There is nothing at ${folder}. Where are the definitions of your Vigie 1? ${VIGIE} upgrade <folder>`);
  if (existsSync(to)) throw new Error(`${to} is there already, and may hold your changes. Delete it first, or use --to another.ts.`);
  const { code, written, groups, carried, stays, done, failed } = await upgraded(folder, projectName());
  for (const { file, error } of failed) console.log(`${red("✗")} ${bold(file)}  ${error}`);
  if (!written && !stays.length) throw new Error(`No definition of the first version in ${folder}.`);
  if (written) {
    mkdirSync(dirname(resolve(to)), { recursive: true });
    writeFileSync(to, code);
    console.log(`${green("✓")} ${bold(to)}  ${many(written, "definition")}`);
    for (const { title, count } of groups) console.log(`  ${String(count).padStart(3)}  ${dim(title)}`);
  }
  if (carried.length) console.log(`\n${bold("Carried over")}  ${carried.join(", ")}\n  An alert made on a page that watches one of them goes on, with the same figure.`);
  if (stays.length) {
    console.log(`\n${bold(`${many(stays.length, "definition")} to keep`)} in ${folder}, where ${stays.length === 1 ? "it goes" : "they go"} on working`);
    reasons(stays);
  }
  if (written) {
    console.log(`\n${bold("Next")}\n  ${VIGIE} check   what each one would have said on your real data\n  ${VIGIE} apply   each takes the place of the old one with its id, and keeps its past`);
    if (done.length) console.log(`  Then delete ${done.join(", ")}: nothing else is in ${done.length === 1 ? "it" : "them"}.`);
  }
  return failed.length ? 1 : 0;
}

/** The app these belong to, as its package.json says. */
function projectName(): string {
  try {
    const { name } = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { name?: string };
    return name?.split("/").at(-1)?.replace(/[^\w.-]+/g, "-") || "app";
  } catch {
    return "app";
  }
}
