import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch as watchFiles, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { type AppJson, type Problem } from "../../sdk/json/index.ts";
import { type Finding } from "../../server/definitions/against.ts";
import { type Applied, type Plan } from "../../server/definitions/apply.ts";
import { type Stays } from "../../server/definitions/as-code.ts";
import { type Exported } from "../../server/definitions/export.ts";
import { type Kept, type Version } from "../../server/definitions/store.ts";
import { isPart } from "../../server/definitions/parts.ts";
import { bold, dim, green, plainly, red, VIGIE } from "../say.ts";

/** `vigie check`, `vigie apply` and `vigie export`: definitions, from the app's own code to the Vigie that uses them. */

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const say = (text = "") => console.log(text);

/** Where definitions usually are, in the order they are looked for. */
export const USUAL = ["vigie", "src/vigie", "app/vigie", "vigie.ts", "src/vigie.ts", "definitions"];
/** The code in a folder, or the one file. */
export const filesAt = (path: string) => (statSync(path).isDirectory() ? readdirSync(path, { recursive: true, encoding: "utf8" }).filter((name) => /\.[jt]sx?$/.test(name) && !name.includes("node_modules")).toSorted().map((name) => join(path, name)) : [path]);
function find(given?: string): string {
  const path = given ? resolve(given) : USUAL.map((each) => resolve(each)).find(existsSync);
  if (!path || !existsSync(path)) throw new Error(given ? `There is nothing at ${given}.` : `No definitions here. They are usually in ./vigie. If yours are elsewhere: ${VIGIE} check src/shop/vigie.ts`);
  return path;
}

/** Two apps of one Vigie each apply their own, and neither takes away what the other says: a file belongs to the package it is in. */
function packageOf(path: string): string | undefined {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    const file = join(folder, "package.json");
    if (existsSync(file)) {
      const { name } = JSON.parse(readFileSync(file, "utf8")) as { name?: string };
      const short = name?.replace(/^@[^/]+\//, "").slice(0, 40);
      return short && isPart(short) ? short : undefined;
    }
    if (folder === dirname(folder)) return undefined;
  }
}

type Read = { app: AppJson; places: Record<string, string>; problems: Problem[]; files: string[]; /** The package it is in. */ of?: string };
async function read(path: string): Promise<Read> {
  const [{ load }, { check }, { review }, { bundled }, { understood }] = await Promise.all([import("../../server/definitions/load.ts"), import("../../server/contract/check.ts"), import("../../server/query/index.ts"), import("../../server/definitions/bundle.ts"), import("../../server/definitions/understood.ts")]);
  const { app, places, problems, files, components } = await load(path);
  const scripts = await bundled(components);
  const checked = check.app(JSON.parse(JSON.stringify({ ...app, components: scripts.components })));
  const wrong = [...problems, ...scripts.problems, ...(checked.ok ? review(understood(checked.value)) : checked.problems)];
  // Two names from one missing file are one mistake.
  const once = [...new Map(wrong.map((problem) => [JSON.stringify(problem), problem])).values()];
  return { app: checked.ok ? checked.value : app, places, problems: once, files, of: packageOf(path) };
}
/** Events alone say nothing to apply: the app says them itself when it starts. */
const isEmpty = ({ format: _, events: __, around: ___, comments: ____, ...kinds }: AppJson) => Object.values(kinds).every((kind) => !kind || !Object.keys(kind).length);

// ── Vigie ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Where = { url?: string; token?: string; project?: string; env?: string; /** Which app of the project this is, when several define their own. */ part?: string };
class Away extends Error {}

/** Vigie on this machine, unless told otherwise. */
const addressOf = ({ url }: Where) => (url ?? process.env.VIGIE_URL ?? "http://localhost:5310").replace(/\/$/, "");
async function ask<T>(where: Where, path: string, body?: object): Promise<T> {
  const address = addressOf(where);
  const token = where.token ?? process.env.VIGIE_TOKEN;
  const headers = { ...(token && { authorization: `Bearer ${token}` }), ...(where.project && { "x-vigie-project": where.project }), ...(body && { "content-type": "application/json" }) };
  const response = await fetch(address + path, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) }).catch(() => {
    throw new Away(`No Vigie answers at ${address}.`);
  });
  const answer = await response.text().then(plainly<T & { error?: string }>).catch(() => undefined);
  if (response.status === 401) throw new Error(token ? "Vigie does not know this token. Was it revoked?" : `Vigie asks who you are. Use ${VIGIE} login, or --token, or VIGIE_TOKEN.`);
  if (!response.ok || !answer) throw new Error(answer?.error ?? `${address} answered ${response.status}, and nothing Vigie would say. Is it the address you open in a browser?`);
  return answer;
}

// ── What is shown ────────────────────────────────────────────────────────────────────────────────────────────────────

const ONE: Record<string, string> = { events: "event", jobs: "job", routes: "route", errors: "error", entities: "entity", actions: "button", alerts: "alert", flows: "flow", screens: "screen", components: "component", project: "project" };
/** "alerts/late.where" is what a person calls the alert "late", at a line of a file. */
function named(at: string, places: Readonly<Record<string, string>>): { what: string; inside: string; line?: string } {
  if (at.startsWith("comments/")) {
    const { what, line } = named(at.slice("comments/".length), places);
    return { what: `comment above ${what}`, inside: "", line };
  }
  if (at.startsWith("around/")) return { what: `context field ${at.slice("around/".length)}`, inside: "" };
  const place = Object.keys(places).filter((key) => at === key || at.startsWith(`${key}.`) || at.startsWith(`${key}[`)).toSorted((a, b) => b.length - a.length)[0];
  const [kind = "", ...rest] = (place ?? at).split("/");
  const inside = place ? at.slice(place.length).replace(/^\./, "") : "";
  return { what: ONE[kind] ? `${ONE[kind]} ${rest.join("/")}` : at, inside, line: place ? places[place] : undefined };
}
function problem({ at, says, fix }: Problem, places: Readonly<Record<string, string>>) {
  const { what, inside, line } = named(at, places);
  say(`${red("✗")} ${bold(line ?? what)}${line ? `  ${what}` : ""}${inside ? dim(` ${inside}`) : ""}`);
  say(`  ${says}${fix ? ` ${fix}` : ""}`);
}
const MARK = { add: green("+"), change: "~", remove: red("-") };
function change({ at, does, parts, lacks, also }: Plan["changes"][number], places: Readonly<Record<string, string>>) {
  const { what, line } = named(at, places);
  say(`${MARK[does]} ${what}${parts?.length ? dim(`  ${parts.join(", ")}`) : ""}${line ? dim(`  ${line}`) : ""}${also ? dim(`  also in ${also.join(", ")}`) : ""}`);
  if (lacks) say(`  ${red("You may not do this.")} It needs the right to: ${lacks}.`);
}
function finding({ at, says, good }: Finding, places: Readonly<Record<string, string>>) {
  const { what, inside } = named(at, places);
  say(`${good ? green("✓") : "!"} ${what}${inside ? ` ${inside.replace(/^fields\./, "")}` : ""}  ${good ? dim(says) : says}`);
}

/** What charts and alerts made on a page name as V1 did. Nobody has to touch them, and this is said once: at the apply that moves them. */
function carried({ carried: over = [], left = [] }: Plan) {
  const used = ({ charts, alerts }: { charts: string[]; alerts: string[] }) => [...charts, ...alerts.map((name) => `the alert ${name}`)].join(", ");
  if (over.length) {
    say(`\n${bold(`Carried over: ${many(over.length, "name")} of before`)}, with the same figures and their past`);
    for (const { name, now, ...at } of over) say(`${green("✓")} ${name}${now ? dim(now.startsWith("alert ") ? "  now an alert" : `  from ${now.replace(":", " ")}`) : ""}  ${used(at)}`);
  }
  if (left.length) {
    say(`\n${bold(`Nothing takes the place of ${many(left.length, "name")}`)}`);
    for (const { name, last, ...at } of left) say(`! ${name}  ${used(at)}${last ? dim(`  last ${last}`) : ""}`);
  }
}

/** Says what would change, and everything that is wrong before it is live. True when it may be applied. */
async function shown({ app, places, problems, files, of }: Read, where: Where): Promise<Plan | undefined> {
  if (isEmpty(app)) {
    const { usesFirstVersion } = await import("./upgrade.ts");
    if (usesFirstVersion(files)) throw new Error(`These are definitions of the first version. They go on working from Vigie's own folder.\nTo write them the new way, and apply them from your app: ${VIGIE} upgrade`);
    if (!problems.length) throw new Error('These files define nothing. An alert, for one: vigie.alert("errors", { on: "requests", share: { outcome: "failed" }, above: "5%" })');
  }
  if (problems.length) {
    for (const each of problems) problem(each, places);
    say(`\n${many(problems.length, "problem")}. Nothing was changed.`);
    return undefined;
  }
  const plan = await ask<Plan>(where, "/api/definitions/plan", { app, places, part: where.part ?? of, environment: where.env });
  if (plan.problems.length) {
    for (const each of plan.problems) problem(each, places);
    say(`\n${many(plan.problems.length, "problem")}. Nothing was changed.`);
    return undefined;
  }
  if (plan.findings.length) {
    say(bold("On what your app really sent"));
    for (const each of plan.findings.toSorted((a, b) => Number(a.good) - Number(b.good))) finding(each, places);
    say();
  }
  say(bold(plan.changes.length ? `${plan.version ? `Against version ${plan.version}` : "The first version"}${where.part ? `, in the part ${where.part}` : ""}` : `Nothing to change: version ${plan.version} already says this.`));
  for (const each of plan.changes) change(each, places);
  for (const { at, by } of plan.differs) {
    const { what, line } = named(at, places);
    say(`! ${what}${line ? dim(`  ${line}`) : ""}  ${by} had it first and says it differently, so its own stays. Rename yours if it is something else.`);
  }
  const gone = plan.changes.filter(({ does }) => does === "remove").length;
  // Whoever applies one folder of two would take away the other.
  if (gone) say(`\n${gone === 1 ? "One is" : `${gone} are`} in use and not in these files: applying removes ${gone === 1 ? "it" : "them"}.${(where.part ?? of) ? "" : ` When another app defines ${gone === 1 ? "it" : "them"}, give each app a name: vigie apply --part api`}`);
  carried(plan);
  if (plan.claims && !plan.changes.length) say(`\nWhat these files define becomes part of ${where.part ?? of ?? "main"}.`);
  return plan;
}

// ── The commands. Each answers with the code to leave with. ──────────────────────────────────────────────────────────

export async function check(path: string | undefined, where: Where): Promise<number> {
  const read_ = await read(find(path));
  try {
    const plan = await shown(read_, where);
    if (!plan) return 1;
    if (plan.changes.length || plan.claims) say(`\nTo use them: ${bold(`${VIGIE} apply${where.part ? ` --part ${where.part}` : ""}`)}`);
    return plan.changes.some(({ lacks }) => lacks) ? 1 : 0;
  } catch (error) {
    if (!(error instanceof Away)) throw error;
    say(`${green("✓")} ${many(read_.files.length, "file")} read, and nothing wrong in them.`);
    say(`! ${error.message} They were not compared with what is live, nor tried on real data. Use --url, or VIGIE_URL.`);
    return 0;
  }
}

export async function apply(path: string | undefined, where: Where & { note?: string; /** A CI, whose token reads nothing. */ inCi?: boolean }): Promise<number> {
  const read_ = await read(find(path));
  if (process.env.VIGIE_EDITING) return applyEdit(read_, where);
  const plan = await shown(read_, where);
  if (!plan) return 1;
  if (!plan.changes.length && !plan.claims) {
    // Whoever lost the key comes back here for it.
    if (needsKey(read_.app) && !where.inCi) sayKey((await ask<Kept & { key: string }>(where, "/api/definitions")).key);
    return 0;
  }
  if (plan.changes.some(({ lacks }) => lacks)) {
    say(`\nNothing was changed: all of it is applied, or none.`);
    return 1;
  }
  const { version, key, watched } = await ask<Applied>(where, "/api/definitions/apply", { app: read_.app, places: read_.places, part: where.part ?? read_.of, note: where.note, over: plan.version });
  say(`\n${green("✓")} Version ${version} is live.${plan.version ? ` To go back: ${bold(`${VIGIE} apply --restore ${plan.version}`)}` : ""}`);
  if (watched) say(`  Alerts watch ${bold(watched)}, and no other environment. To change it: VIGIE_ALERT_ENV on the server.`);
  if (needsKey(read_.app)) sayKey(key);
  return 0;
}
const sayKey = (key: string) => say(`\nYour app answers Vigie once it knows this key. It is public, and says which Vigie to trust.\n  ${bold(`VIGIE_ANSWERS=${key}`)}`);
/** Whether something in it runs in the app. One that says where its app is wants to be called, if only to turn its switches. */
const needsKey = ({ entities, actions, project }: AppJson) => Object.keys(project?.app ?? {}).length > 0 || Object.values(entities).some(({ load }) => load) || Object.values(actions).some(({ does }) => "code" in does);

/** This program again: what a file imports is read once in a process, so each save needs a new one. */
const again = (args: readonly string[]) => spawnSync(process.execPath, [...(Bun.isStandaloneExecutable ? [] : [process.argv[1]!]), ...args], { stdio: "inherit", env: { ...process.env, VIGIE_EDITING: "1" } });

/** Applies what is there, then again at each save, until it is stopped. An open page follows within a second or two. */
export async function follow(path: string | undefined, where: Where): Promise<never> {
  const address = addressOf(where);
  if (!isHere(address)) throw new Error(`--watch makes every save live, so it is for the Vigie on your own machine. This one is ${address}.`);
  const from = find(path);
  const run = () => again(["apply", from, "--url", address, ...(where.project ? ["--project", where.project] : []), ...(where.part ? ["--part", where.part] : [])]);
  run();
  const { app, key } = await ask<Kept & { key: string }>({ ...where, url: address }, "/api/definitions");
  if (needsKey(app)) say(`Your app answers it with ${bold(`VIGIE_ANSWERS=${key}`)}`);
  say(dim(`Watching ${relative(process.cwd(), from) || from}. Save a file, and look at the page.`));
  let waiting: Timer | undefined;
  watchFiles(statSync(from).isDirectory() ? from : dirname(from), { recursive: true }, () => {
    clearTimeout(waiting);
    // An editor writes a file in several steps.
    waiting = setTimeout(run, 80);
  });
  return new Promise(() => {});
}
const isHere = (address: string) => URL.canParse(address) && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname);

/** The demo's shop, with the port it answers on when 5399 is somebody else's. A file of definitions is read without the environment. */
async function readShop(path: string) {
  const read_ = await read(path);
  if (read_.problems.length) throw new Error(read_.problems.map(({ at, says }) => `${at}: ${says}`).join("\n"));
  const { project } = read_.app;
  return { note: "The demo shop", places: read_.places, app: process.env.VIGIE_SHOP_PORT && project ? { ...read_.app, project: { ...project, app: { development: `http://127.0.0.1:${process.env.VIGIE_SHOP_PORT}` } } } : read_.app };
}

/**
 * The definitions of the demo's shop, on a Vigie that has none. Answers with the key its app must know, when they are the
 * ones in use: the caller then answers for that app.
 */
export async function demoApplied(path: string, where: Where, seeding: boolean): Promise<string | undefined> {
  const { version, app, key } = await ask<Kept & { key: string }>(where, "/api/definitions");
  const shop = await readShop(path);
  if (app.project?.id === shop.app.project?.id) return key;
  if (!seeding || version) return undefined;
  await ask<Applied>(where, "/api/definitions/apply", shop);
  return key;
}

/** The same, in the files of the Vigie of this folder: for whoever plays the shop beside it, and has no address to ask. */
export async function demoAppliedHere(path: string): Promise<void> {
  const [{ definitionsOf }, { apply }, { localAccess }, { DEFAULT_PROJECT }] = await Promise.all([import("../../server/definitions/store.ts"), import("../../server/definitions/apply.ts"), import("../../server/access/can.ts"), import("../../server/access/store.ts")]);
  if (definitionsOf(DEFAULT_PROJECT).version) return;
  apply(await readShop(path), { id: "local", name: "You", access: localAccess(), through: "api" });
}

/** While editing, only what a save changes is worth a line. */
async function applyEdit(read_: Read, where: Where): Promise<number> {
  const started = performance.now();
  if (read_.problems.length) {
    for (const each of read_.problems) problem(each, read_.places);
    return 1;
  }
  const plan = await ask<Plan>(where, "/api/definitions/plan", { app: read_.app, places: read_.places, part: where.part ?? read_.of, environment: where.env });
  for (const each of plan.problems) problem(each, read_.places);
  if (plan.problems.length || (!plan.changes.length && !plan.claims)) return plan.problems.length ? 1 : 0;
  for (const each of plan.changes) change(each, read_.places);
  if (plan.changes.some(({ lacks }) => lacks)) return 1;
  const changed = plan.changes.map(({ at }) => at);
  for (const each of plan.findings) if (changed.some((at) => each.at === at || each.at.startsWith(`${at}.`))) finding(each, read_.places);
  await ask<Applied>(where, "/api/definitions/apply", { app: read_.app, places: read_.places, part: where.part ?? read_.of, over: plan.version, editing: true });
  say(`${green("✓")} Live  ${dim(`${new Date().toTimeString().slice(0, 8)}, ${Math.round(performance.now() - started)} ms`)}`);
  return 0;
}

export async function restore(version: string, where: Where): Promise<number> {
  const { version: now, changes } = await ask<Applied>(where, "/api/definitions/restore", { version: Number(version) });
  for (const each of changes) change(each, {});
  say(changes.length ? `\n${green("✓")} Version ${now} is live, and says what version ${version} said.` : `Version ${version} says what is live already.`);
  return 0;
}

/** An app that is no more. */
export async function forget(part: string, where: Where): Promise<number> {
  const { version, changes } = await ask<Applied>(where, "/api/definitions/forget", { part });
  for (const each of changes) change(each, {});
  say(`\n${green("✓")} Version ${version} is live, without ${part}. To go back: ${bold(`${VIGIE} apply --restore ${version - 1}`)}`);
  return 0;
}

export async function versions(where: Where): Promise<number> {
  const { versions: all, version } = await ask<Kept & { versions: Version[] }>(where, "/api/definitions");
  if (!all.length) say("Nothing was applied yet.");
  for (const each of all) say(`${String(each.version).padStart(4)}  ${new Date(each.at).toISOString().slice(0, 16).replace("T", " ")}  ${each.by}${each.note ? dim(`  ${each.note}`) : ""}${each.version === version ? green("  live") : ""}`);
  return 0;
}


/** What was made on the pages of Vigie, as a file to keep with the app. Nothing changes there until it is applied. */
export async function exported(where: Where & { to?: string }): Promise<number> {
  const to = where.to ?? "vigie/from-pages.ts";
  if (existsSync(to)) throw new Error(`${to} is there already, and may hold your changes. Delete it first, or use --to another.ts.`);
  const { code, groups, stays } = await ask<Exported>(where, "/api/definitions/export");
  if (code) {
    mkdirSync(dirname(resolve(to)), { recursive: true });
    writeFileSync(to, withImports(code, to));
    say(`${green("✓")} ${bold(to)}`);
    for (const { title, ids } of groups) say(`  ${title}  ${dim(ids.join(", "))}`);
  } else say(stays.length ? "Nothing here can be written as code." : "Nothing was made on the pages of this project.");
  if (stays.length) {
    say(`\n${bold("Not written, and still there")}`);
    reasons(stays);
  }
  if (code) say(`\nAfter ${bold(`${VIGIE} apply`)}, each one takes the place of the one on its page, with its past.`);
  return 0;
}
/** The same reason is said once, for all it is true of. */
export function reasons(stays: readonly Stays[]) {
  for (const [why, all] of Map.groupBy(stays, (each) => each.why)) say(`  ${all.map(({ id }) => id).join(", ")}\n    ${dim(why)}`);
}

/** An event or a flow of the project is imported from the file that has it. */
function withImports(code: string, to: string): string {
  const folder = USUAL.map((each) => resolve(each)).find(existsSync);
  const texts = (folder ? filesAt(folder) : []).map((file) => ({ file, text: readFileSync(file, "utf8") }));
  return code.replace(/^import \{ (\w+) \} from "definitions:(events|flow):(.+)";$/gm, (_, name: string, what: string, id: string) => {
    const made = new RegExp(`export const (\\w+)\\s*=\\s*vigie\\.${what}\\(\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`);
    const { file, text } = texts.find((each) => made.test(each.text)) ?? {};
    if (!file) return `// Import ${name} from the file that has vigie.${what}("${id}", …).`;
    const held = text!.match(made)![1]!;
    const path = relative(dirname(resolve(to)), file).replaceAll("\\", "/");
    return `import { ${held === name ? name : `${held} as ${name}`} } from "${path.startsWith(".") ? path : `./${path}`}";`;
  });
}
