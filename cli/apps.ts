/** The apps in a folder: the one that is there, or those of its workspaces. `vigie init` connects them, `vigie deploy` declares them. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";

export type Kind = "adonis" | "nest" | "nuxt" | "next" | "vite" | "node";
export type App = {
  folder: string;
  /** Its folder, as a person names it: "apps/api", or nothing when it is the only one. */
  at: string;
  /** What it is called in Vigie, by the same rule as its package. */
  name: string;
  kind: Kind;
  /** "AdonisJS", "SvelteKit". */
  made: string;
};

type Package = { name?: string; type?: string; scripts?: Record<string, string>; workspaces?: readonly string[] | { packages?: readonly string[] }; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
export const packageAt = (folder: string): Package | undefined => {
  try {
    return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Package;
  } catch {
    return undefined;
  }
};

const CONFIG = ["ts", "js", "mjs", "mts", "cjs", "cts"];
/** `vite.config.ts`, however it ends. */
export const configOf = (folder: string, name: string) => CONFIG.map((ending) => join(folder, `${name}.config.${ending}`)).find(existsSync);

/** Built with Vite, by what it depends on. The first that fits: SvelteKit also has Svelte. */
const ON_VITE = { "@sveltejs/kit": "SvelteKit", "@tanstack/react-start": "TanStack Start", "@tanstack/solid-start": "TanStack Start", "@solidjs/start": "SolidStart", vue: "Vue", react: "React", "solid-js": "Solid", svelte: "Svelte", preact: "Preact" } as const;
/** Makes its own server, so there is no index.html to look for. */
const HAS_NO_PAGE = new Set(["@sveltejs/kit", "@tanstack/react-start", "@tanstack/solid-start", "@solidjs/start"]);
const ON_NODE = { fastify: "Fastify", hono: "Hono", express: "Express", koa: "Koa", "@hapi/hapi": "Hapi", elysia: "Elysia", bullmq: "BullMQ" } as const;
const first = <T extends Record<string, string>>(known: T, has: (name: string) => boolean) => (Object.keys(known) as (keyof T & string)[]).find(has);

/** A library may depend on Nest or on Vite too. An app also has what starts it. */
function kindOf(folder: string, { scripts = {}, dependencies = {}, devDependencies = {} }: Package): Pick<App, "kind" | "made"> | undefined {
  const runs = (name: string) => name in dependencies;
  const has = (name: string) => runs(name) || name in devDependencies;
  const there = (...path: string[]) => existsSync(join(folder, ...path));
  if (has("@adonisjs/core") && (there("adonisrc.ts") || there("adonisrc.js"))) return { kind: "adonis", made: "AdonisJS" };
  if (runs("@nestjs/core") && (there("nest-cli.json") || there("src/main.ts") || there("src/main.js"))) return { kind: "nest", made: "NestJS" };
  if (has("nuxt") && configOf(folder, "nuxt")) return { kind: "nuxt", made: "Nuxt" };
  if (runs("next") && (scripts.dev?.includes("next") || scripts.build?.includes("next") || configOf(folder, "next"))) return { kind: "next", made: "Next.js" };
  const vite = has("vite") && configOf(folder, "vite") && first(ON_VITE, has);
  if (vite && (HAS_NO_PAGE.has(vite) || there("index.html"))) return { kind: "vite", made: ON_VITE[vite] };
  const node = first(ON_NODE, runs);
  if (node && (scripts.start || scripts.dev)) return { kind: "node", made: ON_NODE[node] };
  return undefined;
}

/** The value of a variable in the files an app keeps. The example is in the repository, so a CI reads it too. */
function saidIn(folder: string, name: string): string | undefined {
  for (const file of [".env", ".env.example"]) {
    if (!existsSync(join(folder, file))) continue;
    const value = new RegExp(`^\\s*(?:export\\s+)?${name}=\\s*(["']?)([^"'\\n#]*)\\1`, "m").exec(readFileSync(join(folder, file), "utf8"))?.[2]?.trim();
    if (value) return value;
  }
  return undefined;
}
/** Each package reads these, in this order. */
const NAMED_BY: Record<Kind, readonly string[]> = { adonis: ["APP_NAME"], nest: ["OTEL_SERVICE_NAME", "APP_NAME"], node: ["OTEL_SERVICE_NAME", "APP_NAME"], vite: ["VIGIE_SERVICE"], nuxt: ["VIGIE_SERVICE"], next: ["VIGIE_SERVICE"] };
const nameOf = (folder: string, kind: Kind, { name }: Package) => NAMED_BY[kind].map((variable) => saidIn(folder, variable)).find(Boolean) ?? name?.replace(/^@[^/]+\//, "") ?? basename(folder);

/** Where the workspaces are, in the words of npm, Yarn and Bun, or in the file of pnpm. */
function workspacesOf(root: string, { workspaces }: Package): readonly string[] {
  const pnpm = join(root, "pnpm-workspace.yaml");
  if (existsSync(pnpm)) return listIn(readFileSync(pnpm, "utf8"), "packages");
  return "length" in (workspaces ?? {}) ? (workspaces as readonly string[]) : ((workspaces as { packages?: readonly string[] } | undefined)?.packages ?? []);
}

/** One list of a YAML file: on a line, or under its name with a dash before each. Nothing else of the file is read. */
function listIn(yaml: string, name: string): string[] {
  const bare = (text: string) => text.replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2");
  const lines = yaml.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (at < 0) return [];
  const rest = lines.slice(at + 1).filter((line) => line.trim() && !/^\s*#/.test(line));
  const here = lines[at]!.slice(name.length + 1).replace(/^\s*#.*$/, "").trim();
  if (here) return `${here} ${rest.join(" ")}`.match(/^\[([^\]]*)\]/)?.[1]?.split(",").map(bare).filter(Boolean) ?? [];
  const end = rest.findIndex((line) => !/^\s*-\s/.test(line));
  return rest.slice(0, end < 0 ? undefined : end).map((line) => bare(line.replace(/^\s*-\s/, "")));
}

/** A pattern of workspaces, one part of the path after the other: "apps/*", "packages/**", "{apps,tools}/web-*". */
function fits(pattern: string): (folder: string) => boolean {
  const written = pattern.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\{([^}]*)\}/g, (_, any: string) => `(?:${any.replaceAll(",", "|")})`).replace(/\*\*\/|\/\*\*$|\*\*|\*|\?/g, (each) => ({ "**/": "(?:.*/)?", "/**": "(?:/.*)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[each]!);
  const whole = new RegExp(`^${written}$`);
  return (folder) => whole.test(folder);
}
const DEEPEST = 6;
/** Each folder with a package.json under this one, by its path from there. */
const packagesUnder = (root: string, at = "", deep = 0): string[] =>
  readdirSync(join(root, at), { withFileTypes: true }).filter((each) => each.isDirectory() && each.name !== "node_modules" && !each.name.startsWith(".")).flatMap(({ name }) => {
    const folder = at ? `${at}/${name}` : name;
    return [...(existsSync(join(root, folder, "package.json")) ? [folder] : []), ...(deep < DEEPEST ? packagesUnder(root, folder, deep + 1) : [])];
  });

/** The top of a repository and each of its workspaces, "" for the top. */
export function foldersOf(root: string): string[] {
  const own = packageAt(root);
  if (!own) return [];
  const patterns = workspacesOf(root, own).map((each) => ({ not: each.startsWith("!"), fits: fits(each.replace(/^!/, "").replace(/^\.\//, "").replace(/\/$/, "")) }));
  if (!patterns.length) return [""];
  const folders = packagesUnder(root).filter((folder) => patterns.some((each) => !each.not && each.fits(folder)) && !patterns.some((each) => each.not && each.fits(folder)));
  return [...new Set(["", ...folders.toSorted()])];
}

/** From its folder, or from the top of a repository with several. */
export function appsIn(given = process.cwd()): App[] {
  const root = resolve(given);
  return foldersOf(root).flatMap((at) => {
    const folder = join(root, at);
    const read = packageAt(folder);
    const kind = read && kindOf(folder, read);
    return kind ? [{ folder, at, name: nameOf(folder, kind.kind, read), ...kind }] : [];
  });
}

/** The folder that installs: the one with the lockfile, or the nearest one with a package.json. */
export function topOf(folder: string): string | undefined {
  let nearest: string | undefined;
  for (let at = resolve(folder); ; at = resolve(at, "..")) {
    if (existsSync(join(at, "package.json"))) nearest ??= at;
    if (nearest && Object.keys(LOCKS).some((file) => existsSync(join(at, file)))) return at;
    if (existsSync(join(at, ".git")) || at === resolve(at, "..")) return nearest;
  }
}

const LOCKS = { "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lock": "bun", "bun.lockb": "bun", "package-lock.json": "npm" } as const;
export const LOCKFILES = Object.keys(LOCKS);
export type Manager = (typeof LOCKS)[keyof typeof LOCKS];
/** Which one installs here, by the lockfile, which in a monorepo is some folders up. */
export function managerOf(folder: string): Manager {
  for (let at = resolve(folder); ; at = resolve(at, "..")) {
    const lock = Object.keys(LOCKS).find((file) => existsSync(join(at, file)));
    if (lock) return LOCKS[lock as keyof typeof LOCKS];
    if (existsSync(join(at, ".git")) || at === resolve(at, "..")) return "npm";
  }
}
/** Nuxt, Next.js, SvelteKit and the like have a server of their own, which sends too. */
export const hasServer = ({ kind, made }: App) => kind !== "vite" || [...HAS_NO_PAGE].some((name) => ON_VITE[name as keyof typeof ON_VITE] === made);
/** An app of Adonis sends pages of React or Vue when Vite builds them, and says so in the config that its starter made. */
export const makesPages = ({ kind, folder }: App) => kind === "nuxt" || kind === "next" || kind === "vite" || (kind === "adonis" && configOf(folder, "vite") !== undefined);
export const from = (root: string, path: string) => relative(root, path) || ".";
