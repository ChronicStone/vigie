import { parseArgs } from "node:util";
import { closest } from "../server/contract/suggest.ts";
import { bold, dim } from "./say.ts";

/** Written "<value> What it is", "<one|of|these> What it is", or only what it is for one that takes no value. One without words is for Vigie's own use. */
type Options = Readonly<Record<string, string>>;
type About = { does: string; /** What comes after its name, and what that is. */ takes?: readonly [string, string]; options?: Options; such?: readonly string[] };

const DEPLOYS = { url: "<address> Your Vigie. Otherwise VIGIE_URL", token: "<token> A deploy token. Otherwise VIGIE_DEPLOY_TOKEN, which stays out of the shell's history" } as const;
const WHERE = {
  url: "<address> Your Vigie. Otherwise VIGIE_URL, then the one on this machine",
  token: "<token> Otherwise VIGIE_TOKEN, then your sign-in",
  project: "<name> Which project, when there are several",
} as const;
const PART = { part: "<name> Which app this is, when several define their own" } as const;
const PATH = ["[path]", "A folder or a file. Otherwise vigie.ts, or a folder called vigie or definitions"] as const;

/** Every command and what it takes. It is parsed with this and explained with this, so the two never differ. */
export const COMMANDS = {
  "In your app": {
    init: { does: "Connects the app of this folder, or all those of a monorepo, whatever they are made with", options: { url: "<address> Your Vigie. Otherwise the one on this machine", key: "<key> An ingest key. Otherwise someone says yes in the browser", only: "<names> Only these apps, with commas between", "no-definitions": "Writes no vigie.ts" }, such: ["vigie init", "vigie init --url https://vigie.example.com"] },
  },
  "On this machine": {
    up: { does: "Starts Vigie: ClickHouse, what receives and the app", options: { seed: "With a day of an invented shop", port: "<port> Otherwise the first free one from 5310", definitions: "<path> Otherwise ./vigie" }, such: ["vigie", "vigie --seed"] },
    seed: { does: "Sends the invented shop to a Vigie that runs", options: { target: "<address> Where to send it. Otherwise this machine", hours: "<hours> How far back. 24", env: "<name> Which environment. PRD", rate: "<number> Requests a minute. 14", history: "With the four weeks before", live: "Goes on until you stop it", key: "<key> An ingest key", app: "", seed: "", port: "<port>" }, such: ["vigie seed --env DEV --live"] },
    login: { does: "Signs in through the browser, so the commands below need no token", options: { url: "<address> Your Vigie. Otherwise VIGIE_URL", "no-browser": "Only prints the address to open" }, such: ["vigie login --url https://vigie.example.com"] },
    logout: { does: "Ends it", options: { url: "<address> Your Vigie. Otherwise VIGIE_URL" } },
    dev: { does: "To work on Vigie itself, from a checkout", options: { seed: "With a day of an invented shop", port: "<port> Otherwise the first free one from 5310" } },
  },
  "Your definitions": {
    check: { does: "Finds what is wrong, shows what would change, and tries each one on real data. Changes nothing", takes: PATH, options: { ...WHERE, ...PART, env: "<name> The data to try them on" }, such: ["vigie check", "vigie check src/vigie/orders.ts --env staging"] },
    apply: { does: "Uses them from now on", takes: PATH, options: { ...WHERE, ...PART, env: "<name> The data to try them on", note: "<words> Why, for the list of versions", watch: "Again at each save", versions: "Lists what was applied", restore: "<number> Goes back to one of them", forget: "<part> Removes what only this app defined" }, such: ["vigie apply", "vigie apply --watch", "vigie apply --restore 4"] },
    export: { does: "Writes the alerts made on the pages as code", options: { ...WHERE, to: "<file> Otherwise vigie/from-pages.ts" } },
    upgrade: { does: "Writes the definitions of Vigie 1 as those of today", takes: ["[folder]", "Where the old ones are. They are not touched"], options: { to: "<file> Otherwise vigie/from-v1.ts" }, such: ["vigie upgrade definitions"] },
  },
  "From your CI": {
    deploy: { does: "Declares a release, applies your definitions and sends the source maps", options: { service: "<names> What is released, with commas between. Otherwise the apps of this folder", version: "<version> Otherwise the commit your CI builds", env: "<name> Otherwise your main one", maps: "<folder> The source maps of this build, so that its errors show your files", ...PART, "no-apply": "Leaves the definitions as they are", definitions: "<folder> For Vigie 1: which definition files this release has", ...DEPLOYS }, such: ["vigie deploy", "vigie deploy --service shop-api --maps dist"] },
    mark: { does: "Marks a moment on every chart", takes: ["<title> [-- command]", "What happened. With a command, it lasts as long as that runs"], options: { kind: "<migration|campaign|incident|config|note|deploy|release> What sort of moment", at: "<time> When it began. Otherwise now", until: "<time> When it ended", env: "<name> Where it counts. Otherwise everywhere", service: "<name> The same", detail: "<words> More about it", link: "<address> A page that says more", ...DEPLOYS }, such: ['vigie mark "Spring sale" --kind campaign', 'vigie mark "Backfill" -- node backfill.js'] },
    sourcemaps: { does: "Sends the source maps of pages that have a Sentry SDK", takes: ["<folder>", "Where the build is"], options: { "delete-maps": "Removes them from the folder after", ...DEPLOYS }, such: ["vigie sourcemaps dist --delete-maps"] },
    pages: { does: "Writes where the pages of a build send, so that one build goes to two places", takes: ["<folder>", "Where the .html files are"], options: { url: "<address> The Vigie they send to", key: "<key> A browser key, which begins with vb_", env: "<name> Which environment they are", version: "<version> Which release they are", origins: "<addresses> Other sites whose calls carry the trace, with commas between", off: "Takes Vigie out of them" }, such: ["vigie pages dist --env staging --key vb_…", "vigie pages dist --off"] },
    connect: { does: "Says why an agent cannot connect: network, address, token or rights", options: { check: "Tries it", url: "<address> Your Vigie. Otherwise VIGIE_URL", token: "<token> That of the agent. Otherwise VIGIE_TOKEN" }, such: ["vigie connect --check --url https://vigie.example.com"] },
  },
  "On the server": {
    start: { does: "Runs the server. The container does this" },
    setup: { does: "Prints the first ingest key and how to become the owner. Once", options: { email: "<address> Makes the owner now", password: "<password>", name: "<name>" } },
    health: { does: "Ends with 0 when the server answers" },
    doctor: { does: "Says what this server lacks: its secret and those it keeps, ClickHouse, definitions that load" },
    backup: { does: "Copies issues, alerts, keys and accounts. Not telemetry" },
    migrate: { does: "Tries the upgrade to this version on a copy", options: { check: "Vigie upgrades by itself when it starts. This only tries" }, such: ["vigie migrate --check"] },
    token: { does: "Creates a key or a token, and shows it once", options: { kind: "<ingest|browser|deploy|api|mcp> What it is for. Otherwise api", scope: "<read|write|apply> What it may do. For api and mcp", name: "<name> How it appears in the list", env: "<name> Ties an ingest key to one environment", sites: "<addresses> Where a browser key works, with commas between", "per-minute": "<number> The most it may send. For browser" }, such: ["vigie token --kind ingest --name shop-api"] },
    access: { does: "Lets people in: an owner when nobody can, or your Google Workspace", takes: ["<recover|google>", "recover prints a link for an owner. google sets up its sign-in, and without options says what to do at Google"], options: { email: "<address> For recover: which owner", "allow-passwords": "For recover: lets people sign in with a password again", "drop-two-factor": "For recover: forgets the lost device", domain: "<names> For google: the e-mail domains of your Workspace, with commas between", "client-id": "<id> For google. The secret is asked, or read from VIGIE_GOOGLE_CLIENT_SECRET" }, such: ["vigie access recover", "vigie access google --domain example.com --client-id 123-abc.apps.googleusercontent.com"] },
    parity: { does: "Compares with HyperDX, while your app sends to both", options: { url: "<address> The ClickHouse of HyperDX. Otherwise HYPERDX_CLICKHOUSE_URL", user: "<name>", database: "<name>", hours: "<hours> How far back. 24", dashboards: "<file> Compares each tile too" } },
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, About>>>>;

type Groups = typeof COMMANDS;
type All = { [G in keyof Groups]: { [C in keyof Groups[G]]: Groups[G][C] } }[keyof Groups];
export type Command = All extends infer Each ? (Each extends unknown ? keyof Each : never) : never;
type AboutOf<C extends Command> = Extract<All, Record<C, unknown>>[C];
type ValuesOf<O> = { -readonly [K in keyof O]?: O[K] extends `<${string}` ? string : boolean };
export type Given<C extends Command> = AboutOf<C> extends { options: infer O } ? ValuesOf<O> : Record<never, never>;

const all = Object.assign({}, ...Object.values(COMMANDS)) as Readonly<Record<Command, About>>;
export const isCommand = (name: string): name is Command => Object.hasOwn(all, name);

/** What someone typed after a command. A name it does not have is answered with the one that was probably meant. */
export function given<C extends Command>(command: C, args: readonly string[]): { values: Given<C>; positionals: string[] } {
  const known = all[command].options ?? {};
  const options = Object.fromEntries(Object.entries(known).map(([name, said]) => [name, { type: said.startsWith("<") ? ("string" as const) : ("boolean" as const) }]));
  try {
    const { values, positionals } = parseArgs({ args: [...args], options, allowPositionals: true });
    for (const [name, value] of Object.entries(values)) if (typeof value === "string") fits(command, name, valueOf(known[name]!)!, value);
    return { values: values as Given<C>, positionals };
  } catch (error) {
    if (error instanceof Misfit) throw error;
    const name = String(error).match(/'(-{1,2}[^\s'=]+)/)?.[1]?.replace(/^-+/, "") ?? "";
    if (!Object.hasOwn(known, name)) {
      const near = closest(name, Object.keys(known));
      throw new Error(`${called(command)} has no --${name}.${near ? ` Did you mean --${near}?` : ""}\n${more(command)}`);
    }
    const value = valueOf(known[name]!);
    throw new Error(value ? `--${name} needs a value: --${name} <${value}>.\n${more(command)}` : `--${name} takes no value.\n${more(command)}`);
  }
}
class Misfit extends Error {}
const NUMBERS = new Set(["number", "hours", "port"]);
function fits(command: Command, name: string, asked: string, value: string) {
  const among = asked.split("|");
  if (among.length > 1 && !among.includes(value)) throw new Misfit(`--${name} is one of ${among.join(", ")}. "${value}" is none of them.\n${more(command)}`);
  if (NUMBERS.has(asked) && !(Number(value) >= 0 && value.trim())) throw new Misfit(`--${name} takes a number. "${value}" is not one.\n${more(command)}`);
}
const valueOf = (said: string) => said.match(/^<([^>]+)>/)?.[1];
const called = (command: string) => (command === "up" ? "vigie" : `vigie ${command}`);
const more = (command: string) => dim(`All it takes: ${called(command)} --help`);

const lined = (rows: readonly (readonly [string, string])[], wide = Math.max(...rows.map(([name]) => name.length))) => {
  return rows.map(([name, said]) => `  ${bold(name)}${" ".repeat(wide - name.length + 3)}${said}`).join("\n");
};

/** One command: what it does, what it takes, and how it is typed. */
export function explain(command: Command): string {
  const { does, takes, options = {}, such } = all[command];
  const rows = [...(takes ? [[takes[0], takes[1]] as const] : []), ...Object.entries(options).flatMap(([name, said]) => {
    const value = valueOf(said);
    const words = said.replace(/^<[^>]+>\s*/, "");
    return words ? [[`--${name}${value ? ` <${value}>` : ""}`, words] as const] : [];
  })];
  return [`${bold(called(command))}${takes ? ` ${takes[0]}` : ""}`, `${does}.`, ...(rows.length ? [`\n${lined(rows)}`] : []), ...(such ? [`\n${such.map((each) => `  ${dim("$")} ${each}`).join("\n")}`] : [])].join("\n");
}

const LONGEST = Math.max(...Object.keys(all).map((name) => name.length));
export function overview({ version, homepage }: { version: string; homepage: string }): string {
  const groups = Object.entries(COMMANDS).map(([title, commands]) => `${title}\n${lined(Object.entries(commands as Readonly<Record<string, About>>).map(([name, { does }]) => [name === "up" ? "vigie" : name, does] as const), LONGEST)}`);
  return [`${bold("Vigie")} ${version}`, ...groups, `${dim("What one takes:")} vigie check --help\n${dim("All of it:")}       ${homepage}/docs/reference/cli`].join("\n\n");
}

export function unheard(command: string): string {
  const near = closest(command, Object.keys(all));
  return `There is no "vigie ${command}".${near ? ` Did you mean ${called(near)}?` : ""}\n${dim("Every command: vigie --help")}`;
}
