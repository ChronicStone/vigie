import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { basename, join } from "node:path";
import { type Allowed, askForKey, firstRequest, type Found, logsOf, nameEnv, replacedIn, sayHello, setEnv, vigieGiven, vigieHere } from "../../sdk/setup.ts";
import { homepage } from "../../package.json";
import { type App, appsIn, configOf, from, hasServer, type Kind, makesPages, type Manager, managerOf, packageAt } from "../apps.ts";
import { driversIn } from "../drivers.ts";
import { inAdonis, inHandOf, inNest, inNext, inNuxt, inScript, inVite } from "../edits.ts";
import { bad, bold, dim, ok } from "../say.ts";
import { BESIDE, type Watching, watching } from "../watching.ts";

/** `vigie init`: connects what is in this folder, whatever it is. The packages do their own part, and this one knows which. */

export type Asked = { url?: string; key?: string; only?: string; "no-definitions"?: boolean };
const say = (text = "") => console.log(text);
/** Something is left to do by hand. The rest is done. */
const left = (what: string, line?: string) => {
  say(`${bold("!")} ${what}`);
  if (line) say(`${line.split("\n").map((each) => `    ${each}`).join("\n")}`);
};

/** npm repeats its warnings about everything else that the app has at each install, and none is about us. What fails is said. */
const ADDS: Record<Manager, readonly string[]> = { npm: ["install", "--no-fund", "--no-audit", "--loglevel=error"], pnpm: ["add"], yarn: ["add"], bun: ["add"] };
/** At the top of a repository with workspaces, pnpm and Yarn 1 ask whether that is meant. */
const top = (folder: string, manager: Manager) => (manager === "pnpm" && existsSync(join(folder, "pnpm-workspace.yaml")) ? ["-w"] : []);
function run(folder: string, program: string, args: readonly string[], more: Record<string, string> = {}) {
  return spawnSync(program, args, { cwd: folder, stdio: "inherit", env: { ...process.env, VIGIE_INIT: "1", ...more }, shell: process.platform === "win32" }).status === 0;
}
function install(folder: string, ...names: string[]) {
  const { dependencies = {}, devDependencies = {} } = packageAt(folder) ?? {};
  const lacks = names.filter((name) => !(name in dependencies) && !(name in devDependencies));
  if (!lacks.length) return;
  const manager = managerOf(folder);
  if (!run(folder, manager, [...ADDS[manager], ...top(folder, manager), ...lacks])) throw new Error(`${manager} could not install ${lacks.join(" and ")}.`);
  ok(`${lacks.join(", ")} installed`);
}
/** False when the file is not written the way we know, and was left as it is. */
function change(path: string, edit: (source: string) => string | null): boolean {
  const source = readFileSync(path, "utf8");
  let next: string | null = null;
  try {
    next = edit(source);
  } catch {
    // Not something that can be read as a file of settings.
  }
  if (next === null) return false;
  if (next !== source) writeFileSync(path, next);
  return true;
}

/** `also` are packages that this app needs for something else, so that they are installed at once. */
type With = { vigie: Found; key: string; pages: Allowed["pages"]; also: readonly string[]; beside?: Watching };
type Setup = (app: App, given: With) => Promise<void> | void;
/** The file for one's own machine. The starters of Next.js and of Vite keep `.env.local` out of git, and not `.env`. */
const envOf = ({ kind }: App) => (kind === "next" || kind === "vite" ? ".env.local" : ".env");
function inEnvironment(app: App, values: Record<string, string>) {
  const [file, example] = [join(app.folder, envOf(app)), join(app.folder, ".env.example")];
  const names = Object.keys(values);
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const replaced = replacedIn(before, values);
  writeFileSync(file, names.reduce((text, name) => setEnv(text, name, values[name]!), before));
  if (existsSync(example)) change(example, (source) => nameEnv(source, ...names));
  ok(`${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ` : ""}${names.at(-1)} in ${envOf(app)}`);
  if (replaced.length) left(`${replaced.join(" and ")} said something else there. The old ${replaced.length > 1 ? "lines are" : "line is"} above the new, as a comment.`);
}
const flagsOf = ({ url }: Found, key: string) => [`--url=${url}`, ...(key ? [`--key=${key}`] : [])];

/** One of the lines that a build reads. */
function inConfig(name: "vite" | "nuxt" | "next", edit: (source: string) => string | null, byHand: string): Setup {
  return (app, { vigie: { mode, url }, key, pages, also, beside }) => {
    const { folder } = app;
    install(folder, "@vigiejs/web", ...also);
    const path = configOf(folder, name);
    if (!path && name === "next") {
      writeFileSync(join(folder, "next.config.ts"), "import { withVigie } from '@vigiejs/web/next'\n\nexport default withVigie({})\n");
      ok("next.config.ts made, with withVigie()");
    } else if (path && change(path, edit)) ok(`${byHand.split("\n").at(-1)!.trim()} in ${basename(path)}`);
    else left(`${path ? basename(path) : `${name}.config`} is not written the way I know, so it was left as it is. Add:`, byHand);
    if (!beside && BUILT[app.made] && driversIn(packageAt(folder)?.dependencies).length) startsWithUs(app, BUILT[app.made]!);
    // A Vigie of this machine is found by itself, and asks for no key.
    if (mode === "local") return;
    // The package of Adonis has written the key of the server already.
    const [ofServer, ofPage] = [hasServer(app) && app.kind !== "adonis" ? key : "", pages[app.name] ?? ""];
    inEnvironment(app, { VIGIE_URL: url, ...(ofServer && { VIGIE_KEY: ofServer }), ...(ofPage && { VIGIE_BROWSER_KEY: ofPage }) });
    if (!ofPage) left(`Its pages send nothing yet. Make a key for a page in ${url}/settings/keys, and add it in ${envOf(app)}:`, "VIGIE_BROWSER_KEY=vb_…");
  };
}

const FIRST = "--import @vigiejs/sdk/register";
/** Their own part follows pages and routes, and no query. How each starts what it built, with the SDK in it. */
const BUILT: Record<string, string> = {
  // Windows has no way to set a variable for one command alone.
  "Next.js": process.platform === "win32" ? `node ${FIRST} node_modules/next/dist/bin/next start` : `NODE_OPTIONS="${FIRST}" next start`,
  SvelteKit: `node ${FIRST} build/index.js`,
  ...Object.fromEntries(["Nuxt", "TanStack Start", "SolidStart"].map((name) => [name, `node ${FIRST} .output/server/index.mjs`])),
};

const SETUP: Record<Kind, Setup> = {
  /** What `node ace add` does, with all that is needed installed at once: npm takes ten seconds and more each time. */
  async adonis(app, given) {
    const { folder } = app;
    const { vigie, key, also, beside } = given;
    const apart = beside?.follows ? { VIGIE_BESIDE: "1" } : undefined;
    install(folder, "@vigiejs/adonis", ...(apart ? [] : ["@adonisjs/otel"]), ...(makesPages(app) ? ["@vigiejs/web"] : []), ...also);
    if (!run(folder, "node", ["ace", "configure", "@vigiejs/adonis", ...flagsOf(vigie, key)], apart)) throw new Error("node ace configure @vigiejs/adonis did not end well. What it said is above.");
    if (makesPages(app)) await SETUP.vite(app, given);
  },
  nest({ folder }, { vigie, key, also }) {
    install(folder, "@vigiejs/nestjs", ...also);
    const command = join(folder, "node_modules/@vigiejs/nestjs/build/cli/init.js");
    if (!run(folder, "node", [command, "init", "--no-install", ...flagsOf(vigie, key)])) throw new Error("The installer of @vigiejs/nestjs did not end well. What it said is above.");
  },
  vite: inConfig("vite", inVite, "import { vigie } from '@vigiejs/web/vite'\nplugins: [vigie()]"),
  nuxt: inConfig("nuxt", inNuxt, "modules: ['@vigiejs/web/nuxt']"),
  next: inConfig("next", inNext, "import { withVigie } from '@vigiejs/web/next'\nexport default withVigie(config)"),
  async node(app, { vigie, key, beside }) {
    const { folder, name } = app;
    if (beside) install(folder, "@vigiejs/sdk");
    else startsWithUs(app);
    inEnvironment(app, { VIGIE_URL: vigie.url, VIGIE_KEY: key });
    const wrong = await sayHello(vigie, key, name);
    if (wrong) left(`${wrong} Look at VIGIE_URL and VIGIE_KEY in .env.`);
    else ok("Vigie takes what this key sends");
  },
};
/** Ours is loaded first, from the script that starts the app. */
function startsWithUs({ folder }: App, built?: string) {
  install(folder, "@vigiejs/sdk", "@opentelemetry/auto-instrumentations-node");
  const path = join(folder, "package.json");
  const source = readFileSync(path, "utf8");
  const { scripts = {} } = JSON.parse(source) as { scripts?: Record<string, string> };
  const changed = ["start", "dev"].filter((script) => scripts[script] && inScript(scripts[script]) !== scripts[script]);
  // Written in the text, so that the file keeps its spaces.
  const next = changed.reduce((text, script) => text.replace(`${JSON.stringify(scripts[script])}`, () => JSON.stringify(inScript(scripts[script]!))), source);
  if (next !== source) writeFileSync(path, next);
  const ready = ["start", "dev"].filter((script) => scripts[script] && inScript(scripts[script]).includes("@vigiejs/sdk/register"));
  // Of an app that is built, "dev" is the server of its framework: only "start" is what runs.
  if (built ? ready.includes("start") : ready.length) ok(`${ready.map((script) => `"${script}"`).join(" and ")} in package.json ${ready.length > 1 ? "start" : "starts"} it first`);
  else if (built) left("To see its queries too, start what you built with one module more:", built);
  else left("I could not tell how this app starts. Start it with one module more:", `node ${FIRST} server.js`);
}
/** Theirs starts as it did. What to write, and where, is said and not done: the file is of whoever set it up. */
function sayBeside({ by, file, lines, more, isIn }: Watching) {
  if (isIn) return ok(`${by} sends to Vigie too, in ${file}`);
  left(`${by} watches this app already. How it starts stays as it is, and Vigie takes nobody's place.${lines ? ` To have it in both, in ${file ?? "the file that starts it"}:` : ""}`, lines || undefined);
  if (more) say(`  ${more}`);
  say(`  ${dim(BESIDE)}`);
}

/** A build that takes only what is in src, as Nest and many servers have it, stops at a file beside it. */
const takesOnlySource = (folder: string) => existsSync(join(folder, "tsconfig.json")) && /^\s*"rootDir"\s*:\s*"(?:\.\/)?src\/?"/m.test(readFileSync(join(folder, "tsconfig.json"), "utf8"));
/** Read by the server, or by nothing but the build of a page. */
const placeOf = ({ folder, kind }: App) => join(folder, kind === "nest" || takesOnlySource(folder) ? "src/vigie.ts" : "vigie.ts");
const PLACES = ["vigie.ts", "vigie", "src/vigie.ts", "src/vigie", "app/vigie"];
const start = (names: string, alert: string) => `import { ${names} } from "@vigiejs/sdk";

${alert}
// Give a route, a job or an order the name your team uses, and say what should happen to it:
// ${homepage}/docs/reference/code
`;
const OF_REQUESTS = start("vigie", `/** One request in twenty is answered with an error of ours. */
vigie.alert("requests-fail", {
  label: "Requests fail",
  on: "requests",
  share: { status: { above: 499 } },
  above: "5%",
  over: "10m",
  atLeast: 20,
});
`);
const OF_PAGES = start("page, vigie", `/** One visitor in four waits long before the first page shows. */
vigie.alert("home-slow", {
  label: "The first page shows slowly",
  on: page("/"),
  p75: "lcp",
  above: "2.5s",
  over: "1h",
  atLeast: 20,
});
`);
/** One file for all of them, in the app that answers requests. That one also sends what the file names. */
function whereDefinitions(root: string, apps: readonly App[]) {
  const there = apps.flatMap(({ folder }) => PLACES.map((each) => join(folder, each))).concat(PLACES.map((each) => join(root, each))).find(existsSync);
  const app = there ? apps.find((each) => placeOf(each) === there) : (apps.find((each) => !makesPages(each)) ?? apps[0]!);
  return { there, app, file: there ?? placeOf(app!) };
}
/** A file of the app that its starter made, to write ours in the same hand. */
const besideIt = ({ folder }: App) => ["adonisrc.ts", "src/app.module.ts", "src/main.ts", "src/index.ts", "index.ts", "src/server.ts", "server.ts", "server.js"].map((name) => join(folder, name)).concat(["vite", "next", "nuxt"].flatMap((name) => configOf(folder, name) ?? [])).find(existsSync);
function writeDefinitions(root: string, apps: readonly App[]) {
  const { there, app, file } = whereDefinitions(root, apps);
  if (app) install(app.folder, "@vigiejs/sdk");
  if (there) ok(`${from(root, there)} is there, and stays as it is`);
  else {
    const beside = besideIt(app!);
    const text = app!.kind === "vite" ? OF_PAGES : OF_REQUESTS;
    writeFileSync(file, beside ? inHandOf(readFileSync(beside, "utf8"), text) : text);
    ok(`${from(root, file)} says what should happen. It starts with one alert`);
  }
  if (app?.kind === "adonis") namesInAdonis(app.folder);
  if (app?.kind === "nest" && !change(join(app.folder, "src/app.module.ts"), inNest)) left("Let your module read it:", "VigieModule.forRoot({ definitions: () => import('./vigie.js') })");
}
/** `#vigie` is this file, as the other folders of an Adonis app have their names. */
function namesInAdonis(folder: string) {
  const path = join(folder, "package.json");
  const named = change(path, (source) => {
    const json = JSON.parse(source) as { imports?: Record<string, string> };
    if (!json.imports || json.imports["#vigie"]) return json.imports ? source : null;
    const ending = Object.values(json.imports).some((each) => typeof each === "string" && each.endsWith(".ts")) ? "ts" : "js";
    json.imports["#vigie"] = `./vigie.${ending}`;
    return `${JSON.stringify(json, null, /^[ \t]+/m.exec(source)?.[0] ?? 2)}\n`;
  });
  if (!named || !change(join(folder, "config/vigie.ts"), inAdonis)) left("Let the app read it, in config/vigie.ts:", "definitions: () => import('#vigie'),");
}

/** Whether git would keep the file that now holds a key. */
const wouldBeKept = (app: App) => existsSync(join(app.folder, envOf(app))) && spawnSync("git", ["check-ignore", "-q", envOf(app)], { cwd: app.folder }).status === 1;

function forCi(root: string, url: string) {
  if (existsSync(join(root, ".gitlab-ci.yml"))) return { where: ".gitlab-ci.yml", line: "- npx @vigiejs/cli deploy", more: `VIGIE_URL is ${url}. VIGIE_DEPLOY_TOKEN is a masked variable of the project.` };
  const folder = join(root, ".github/workflows");
  const flows = existsSync(folder) ? readdirSync(folder).filter((name) => /\.ya?ml$/.test(name)) : [];
  const flow = flows.find((name) => /deploy|release|prod/i.test(name)) ?? (flows.length === 1 ? flows[0] : undefined);
  return { where: flow ? `.github/workflows/${flow}` : "your CI", line: `- run: npx @vigiejs/cli deploy\n  env:\n    VIGIE_URL: ${url}\n    VIGIE_DEPLOY_TOKEN: \${{ secrets.VIGIE_DEPLOY_TOKEN }}` };
}

async function ask(question: string, fallback: string) {
  if (!process.stdin.isTTY) return fallback;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await reader.question(`${question} ${dim(`(${fallback})`)} `)).trim();
  reader.close();
  return answer || fallback;
}

/** Where to send: what was given, the one of this machine, or an answer. */
async function whichVigie(url: string | undefined): Promise<Found> {
  if (url) return vigieGiven(url);
  const here = await vigieHere();
  if (here) return here;
  if (!process.stdin.isTTY) throw new Error("No Vigie runs on this machine. Say where yours is: vigie init --url https://vigie.example.com");
  return vigieGiven(await ask("No Vigie runs on this machine. Where is yours?", "https://vigie.example.com"));
}

/** With another tool in the app, only a request that arrived says that both have it. */
async function waitFor(apps: readonly App[], vigie: Found, { secret, environment }: { secret?: string; environment?: string }) {
  const names = apps.map(({ name }) => name).join(" and ");
  const logs = logsOf(vigie, environment);
  const byHand = `Once the lines are in, start ${names} and call a route. It is in Vigie when the request is at ${logs}`;
  if (!process.stdin.isTTY || (vigie.mode === "server" && !secret)) return say(`\n${byHand}`);
  say(`\nPut the lines in, start ${names} and call a route. I wait for the first request, and Ctrl+C leaves that to you: ${logs}`);
  const since = Date.now();
  await Promise.all(apps.map(async ({ name }) => {
    const request = await firstRequest(vigie, name, { secret, since });
    if (request) ok(`Vigie heard ${name}${request.service === name ? "" : `, which calls itself ${request.service}`}: ${request.name}`);
    else left(`No request of ${name} was seen. ${byHand}`);
  }));
}

export async function init(root: string, { url, key: given, only, ...asked }: Asked): Promise<number> {
  const found = appsIn(root);
  const wanted = only?.split(",").map((each) => each.trim());
  const apps = wanted ? found.filter(({ name, at }) => wanted.includes(name) || wanted.includes(at)) : found;
  if (!found.length) throw new Error(`I find no app here that I know: AdonisJS, NestJS, Nuxt, Next.js, one built with Vite, or a Node server. Run this next to its package.json.\nAnything else sends OpenTelemetry: ${homepage}/docs/start/opentelemetry`);
  if (!apps.length) throw new Error(`--only names none of these: ${found.map(({ name }) => name).join(", ")}.`);
  const [wide, made] = [Math.max(...apps.map(({ name }) => name.length)), Math.max(...apps.map((app) => app.made.length))];
  for (const app of apps) say(`  ${bold(app.name.padEnd(wide))}  ${app.made.padEnd(made)}  ${dim(app.at || "here")}`);
  if (apps.length > 1 && /^n/i.test(await ask("\nConnect all of them? To choose: vigie init --only <names>", "yes"))) return 1;

  const vigie = await whichVigie(url);
  say();
  ok(`Vigie is at ${vigie.url}`);
  // One yes in the browser for all of them: a key says who sends, and each app says its own name.
  const [servers, fronts] = [apps.filter(hasServer), apps.filter(makesPages)];
  let key = given ?? "";
  let pages: Allowed["pages"] = {};
  let environment: string | undefined;
  let secret: string | undefined;
  if (!key && vigie.mode === "server") {
    const name = apps.length > 1 ? (packageAt(root)?.name?.replace(/^@[^/]+\//, "") ?? basename(root)) : apps[0]!.name;
    const allowed = await askForKey(vigie, name, (asked) => say(`Say yes in Vigie. The code is ${bold(asked.code)}\n  ${asked.url}`), { pages: fronts.map((app) => app.name), server: servers.length > 0 });
    if (!allowed) throw new Error(`Vigie at ${vigie.url} does not answer. Is it the address you open in a browser?`);
    ({ key, pages, environment, secret } = allowed);
  }

  const readsNames = asked["no-definitions"] ? undefined : whereDefinitions(root, apps).app;
  const failed: string[] = [];
  const watched: App[] = [];
  for (const app of apps) {
    say(`\n${bold(app.name)}`);
    try {
      // Looked for before anything is installed, so that nothing of ours is found.
      const beside = watching(app);
      await SETUP[app.kind](app, { vigie, key, pages, beside, also: app === readsNames ? ["@vigiejs/sdk"] : [] });
      if ((key || pages[app.name]) && wouldBeKept(app)) left(`${envOf(app)} holds a key now, and git does not ignore it. Add it to .gitignore.`);
      if (beside) {
        sayBeside(beside);
        if (hasServer(app)) watched.push(app);
      }
    } catch (error) {
      failed.push(app.name);
      bad(error instanceof Error ? error.message : String(error));
    }
  }
  const told = failed.length ? `${failed.join(", ")} ${failed.length === 1 ? "is" : "are"} not connected. What went wrong is above, and vigie init goes on from there.` : "";
  if (failed.length === apps.length) {
    say(`\n${told}`);
    return 1;
  }
  if (!asked["no-definitions"]) {
    say(`\n${bold("Your definitions")}`);
    writeDefinitions(root, apps.filter(({ name }) => !failed.includes(name)));
  }

  // Through a tunnel, the address of here is not the one that a CI can reach.
  const server = vigie.mode === "server" && !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::|$)/.test(vigie.url) ? vigie.url : "https://vigie.example.com";
  const ci = forCi(root, server);
  say(`\n${bold(`One line in ${ci.where}`)}, after the deploy\n${ci.line.split("\n").map((each) => `    ${each}`).join("\n")}`);
  if (ci.more) say(`  ${ci.more}`);
  const secrets = [
    ...(servers.length ? [["VIGIE_KEY", "where the app runs", "a key for an app"]] : []),
    ...(fronts.length ? [["VIGIE_BROWSER_KEY", "where the pages are built", "a key for a page, with the address of its site"]] : []),
    ["VIGIE_DEPLOY_TOKEN", "in your CI", "a deploy token"],
    ["VIGIE_URL", "beside each of them", server],
  ] as const;
  say(`\n${bold("Its keys in production")}, ${vigie.mode === "server" ? `from ${vigie.url}/settings/keys` : "once Vigie is on a server"}`);
  for (const [name, where, what] of secrets) say(`    ${name!.padEnd(20)}${where!.padEnd(27)}${dim(what!)}`);
  if (watched.length) await waitFor(watched, vigie, { secret, environment });
  else say(`\nStart ${apps.length > 1 ? "them" : "it"}, open a page or call a route, and look at ${logsOf(vigie, environment)}`);
  if (told) say(`\n${told}`);
  return failed.length ? 1 : 0;
}
