import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { type Stays, type Written } from "../../server/definitions/as-code.ts";
import { managerOf } from "../apps.ts";
import { usesFirstVersion } from "../first-version.ts";
import { left, renamed } from "../renames.ts";
import { ask, bad, bold, dim, green, itsOutput, ok, red, told, VIGIE } from "../say.ts";
import { AROUND_CODE, sourcesIn } from "../sources.ts";
import { filesOf, letGo, spareIn } from "../spare.ts";
import { filesAt, reasons } from "./definitions.ts";
import { sdkOf } from "./types.ts";

/** What each of the others needs from a person, since only they know their code. */
const BY_HAND = {
  pages: "Its blocks read SQL. A dashboard made on its page asks questions.",
  dashboards: "Its charts read SQL. The new ones are made on their page.",
  errorRenderers: "Say it of the error: defineError(YourError, { why, fix }).",
  tools: "Agents read everything by themselves. For something that changes your app: defineAction().",
  views: "Nothing new replaces it.",
  statusPages: "It goes on from here. A new one is made on its page.",
  channels: "It runs code of its own when it sends.",
  enrichers: "It runs code on each event.",
  healthRules: "Nothing new replaces it.",
  identities: "It reads your people. Nothing new replaces it.",
} as const;

const [SHARES, LIMITS] = ["Shares to keep", "Limits inside each request"];
export type Upgraded = { code: string; written: number; groups: { title: string; count: number }[]; /** Objectives and rules that are alerts now: what a page made on them goes on. */ carried: string[]; stays: (Stays & { file?: string })[]; /** Files that hold nothing else, so they can be deleted once the new ones are live. */ done: string[]; /** Written, and what the old one did that the new one does not. */ lost: { id: string; says: readonly string[] }[]; /** What Vigie does by itself now. */ needless: { id: string; why: string }[]; failed: { file: string; error: string }[] };

/** Definitions of the first version, as one file of the second. Nothing is changed where they are. */
export async function upgraded(folder: string, project = "app"): Promise<Upgraded> {
  process.env.VIGIE_DEFINITIONS = resolve(folder);
  const [{ loadExtensions }, { config }, code, { rendererAsCode }] = await Promise.all([import("../../server/extensions/index.ts"), import("../../server/config.ts"), import("../../server/definitions/as-code.ts"), import("../../server/definitions/renderer-as-code.ts")]);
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

  const [lost, needless, fields]: [Upgraded["lost"], Upgraded["needless"], Set<string>] = [[], [], new Set()];
  const renderers = found.renderers.flatMap((renderer) => {
    const made = rendererAsCode(renderer);
    if ("needless" in made) {
      needless.push({ id: made.id, why: made.needless });
      return [];
    }
    if ("code" in made && !fields.has(made.id)) {
      fields.add(made.id);
      if (made.lost.length) lost.push({ id: made.id, says: made.lost });
      return [made];
    }
    stays.push({ id: made.id, why: "why" in made ? made.why : `Another one is for ${made.id} too, and a field has one renderer.`, file: renderer.file });
    kept.add(renderer.file);
    return [];
  });

  const { providers, slos = [], rules = [], tasks, retryLadder } = found.catalog;
  const masks = found.redactors.filter(({ name, keys, mask, file }) => {
    if (!keys && !mask) return true;
    stays.push({ id: name, why: keys ? "It finds the names of fields with an expression. List them: defineProject(…, { redact: { attributes } })." : "It writes a mask of its own.", file });
    kept.add(file);
    return false;
  });
  const paths = masks.flatMap((one) => one.paths ?? []);
  const about = { ...(Object.keys(providers).length && { names: { ...providers } }), ...(paths.length && { redact: { paths } }) };
  const one: Written[] = Object.keys(about).length ? [{ id: project, uses: [], code: `defineProject(${code.text(project)}, ${code.object(about, "")});` }] : [];
  const groups = [
    { title: "The words people use, and what is never stored", all: one },
    { title: "Entities that flows follow", all: code.thingsAsCode(found.processes) },
    group("Flows", found.processes, (process) => code.processAsCode(process, found.processes)),
    group("Addresses that are checked", found.monitors, code.probeAsCode),
    group("Alerts", found.alerts, (alert) => code.alertAsCode({ id: alert.id, name: alert.name, rule: alert })),
    group(SHARES, slos, code.sloAsCode),
    group(LIMITS, rules, code.ruleAsCode),
    { title: "How a log is read. A title takes the place of its own words: without one, they stay", all: renderers },
  ];
  if (Object.keys(tasks).length || retryLadder?.length) stays.push({ id: "jobs of the catalogue", why: "The switch, the concurrency and the file of a job are said there only. For a clock: defineJob(YourJob, { every: \"5m\" })." });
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
    lost,
    needless,
    failed: found.loaded.filter(({ ok }) => !ok).map(({ file, error = "" }) => ({ file, error })),
  };
}

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The names of before 2.4 in the code of an app, written as those of today, and what only a person can change. */
function rename(folder: string) {
  const sdk = sdkOf(folder);
  const written: string[] = [];
  const stays: { id: string; why: string }[] = [];
  for (const file of [...sourcesIn(folder), ...sourcesIn(folder, AROUND_CODE)]) {
    const source = readFileSync(file, "utf8");
    const now = AROUND_CODE.test(file) ? undefined : renamed(source, sdk);
    const why = left(now ?? source);
    const id = relative(folder, file);
    if (now !== undefined) { writeFileSync(file, now); written.push(id); }
    if (why) stays.push({ id, why });
  }
  return { written, stays };
}

const take = (folder: string, names: readonly string[]) => spawnSync(managerOf(folder), [managerOf(folder) === "npm" ? "uninstall" : "remove", ...names], { cwd: folder, stdio: itsOutput(), shell: process.platform === "win32" }).status === 0;
/** What an earlier Vigie had installed goes, once somebody says yes. */
async function lighten(root: string, all: ReturnType<typeof spareIn>, yes?: boolean): Promise<number> {
  console.log("Vigie holds OpenTelemetry itself now, so these can go:");
  for (const spare of all) console.log(`  ${bold(spare.app.name)}  ${spare.names.join(", ")}  ${dim(`in ${filesOf(spare, root).join(", ")}`)}`);
  told({ spare: all.map((spare) => ({ app: spare.app.name, packages: spare.names, files: filesOf(spare, root) })) });
  if (!yes && (!process.stdin.isTTY || /^n/i.test(await ask("\nTake them out?", "yes")))) {
    console.log(`Nothing was changed. To do it: ${VIGIE} upgrade --yes`);
    return 0;
  }
  const failed = all.filter((spare) => {
    const isGone = letGo(spare, take);
    (isGone ? ok : bad)(isGone ? `${spare.app.name} is lighter by ${many(spare.names.length, "package")}. Start it, and look at a request` : `${spare.app.name} is as it was: ${managerOf(spare.app.folder)} did not take them out. What it said is above.`);
    return !isGone;
  });
  return failed.length ? 1 : 0;
}

/** `vigie upgrade`: all that an app of an earlier 2.x has to change, and `vigie upgrade <folder> --to vigie/from-v1.ts`: the definitions of Vigie 1. */
export async function upgrade(given: string | undefined, { to, yes }: { to?: string; yes?: boolean } = {}): Promise<number> {
  if (given) return definitions(given, to);
  let hasSaid = false;
  const next = () => { if (hasSaid) console.log(); hasSaid = true; };
  const { written: files, stays: byHand } = rename(process.cwd());
  if (files.length) {
    next();
    console.log(`${green("✓")} ${many(files.length, "file")} written with the names of today, such as defineAlert for vigie.alert\n${files.map((file) => `  ${file}`).join("\n")}`);
  }
  if (byHand.length) {
    next();
    console.log(bold("For you to write"));
    reasons(byHand);
  }
  const spare = spareIn(process.cwd());
  if (spare.length) next();
  const code = spare.length ? await lighten(process.cwd(), spare, yes) : 0;
  const folder = process.env.VIGIE_DEFINITIONS ?? "definitions";
  // What is there may be of today too: only a folder that somebody names has to be of the first version.
  if (existsSync(folder) && usesFirstVersion(filesAt(folder))) {
    next();
    return Math.max(await definitions(folder, to), code);
  }
  if (!hasSaid) console.log(`${green("✓")} Nothing here is of an earlier Vigie. For the definitions of Vigie 1, say where they are: ${VIGIE} upgrade <folder>`);
  return code;
}
async function definitions(folder: string, to = "vigie/from-v1.ts"): Promise<number> {
  if (!existsSync(folder)) throw new Error(`There is nothing at ${folder}. Where are the definitions of your Vigie 1? ${VIGIE} upgrade <folder>`);
  if (existsSync(to)) throw new Error(`${to} is there already, and may hold your changes. Delete it first, or use --to another.ts.`);
  const { code, written, groups, carried, stays, done, lost, needless, failed } = await upgraded(folder, projectName());
  for (const { file, error } of failed) console.log(`${red("✗")} ${bold(file)}  ${error}`);
  if (!written && !stays.length && !needless.length) throw new Error(`No definition of the first version in ${folder}.`);
  if (written) {
    mkdirSync(dirname(resolve(to)), { recursive: true });
    writeFileSync(to, code);
    console.log(`${green("✓")} ${bold(to)}  ${many(written, "definition")}`);
    for (const { title, count } of groups) console.log(`  ${String(count).padStart(3)}  ${dim(title)}`);
  }
  if (carried.length) console.log(`\n${bold("Carried over")}  ${carried.join(", ")}\n  An alert made on a page that watches one of them goes on, with the same figure.`);
  if (lost.length) {
    console.log(`\n${bold("Written, without all that the old one did")}  ${dim("said above each in the file too")}`);
    reasons(lost.flatMap(({ id, says }) => says.map((why) => ({ id, why }))));
  }
  if (needless.length) {
    console.log(`\n${bold("Not needed any more")}`);
    reasons(needless);
  }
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
