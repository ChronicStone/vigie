/** What a Vigie before 2.4 had an app install, and that Vigie holds itself since: OpenTelemetry, and the package of Adonis for it. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type App, appsIn, packageAt, topOf } from "./apps.ts";
import { without } from "./edits.ts";

const [FOLLOWS, OF_ADONIS] = ["@opentelemetry/auto-instrumentations-node", "@adonisjs/otel"];
/** `edits`: each file as it would be, and null for one that goes. */
export type Spare = { app: App; names: string[]; edits: Record<string, string | null> };

/** A file, however it was formatted since: without its comments, its spaces, and the marks that a formatter puts or takes. */
const shapeOf = (source: string) => createHash("sha256").update(source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/\s|;|,(?=\s*[)\]}])/g, "").replaceAll("'", '"')).digest("hex").slice(0, 16);
/** config/otel.ts as 2.0 wrote it, and as each one after it did. Nothing in it is of the app, and config/vigie.ts says the same. */
const CONFIG = new Set(["7bfc5044b73d2d3f", "37803d4fd4079727"]);
/** otel.ts as @adonisjs/otel writes it. */
const BEGINS = "bf4cf41d11b07d19";
/** As `node ace add @vigiejs/adonis` writes it. */
export const OTEL = `/**
 * Imported first in bin/server.ts, so that what the app loads after it is followed. All there is to say is in config/vigie.ts.
 */
import { start } from '@vigiejs/adonis/start'

await start(() => import('#config/vigie'))
`;

function withoutOtel(folder: string): Spare["edits"] {
  const read = (file: string) => (existsSync(join(folder, file)) ? readFileSync(join(folder, file), "utf8") : "");
  const [begins, config] = [read("otel.ts"), read("config/otel.ts")];
  const isOurs = !config && begins.includes("@vigiejs/adonis/start");
  // One that somebody wrote in says more than we can tell, so it stays, and all that it needs with it.
  if (!isOurs && !(CONFIG.has(shapeOf(config)) && shapeOf(begins) === BEGINS)) return {};
  const listed = ["adonisrc.ts", "start/kernel.ts"].flatMap((file) => {
    const [source, next] = [read(file), without(read(file), `${OF_ADONIS}/`)];
    return next === source ? [] : [[file, next] as const];
  });
  return { ...(!isOurs && { "otel.ts": OTEL, "config/otel.ts": null }), ...Object.fromEntries(listed) };
}

const NOT_OF_THE_APP = /^(?:node_modules|dist|build|coverage|tmp|\.(?:git|next|nuxt|output|turbo|cache|svelte-kit|vercel|yarn|pnpm-store|idea|vscode))$/;
/** Code, and all that may say how an app is started. */
const SAYS_IT = /(?:\.(?:[cm]?[jt]sx?|json|ya?ml|toml|tf|hcl|nix|service|conf|cfg|ini|mk|sh|bash|zsh|ps1|cmd|bat|dockerfile|env[\w.]*)|^(?:Docker|Container|Proc|Make|just|Jenkins|Caddy|Earth)file[\w.-]*)$/i;
const NOT_READ = /^(?:package\.json|package-lock\.json|pnpm-lock\.yaml)$/;
/** Whether the app asks for it by its name somewhere: in its code, or in how it is started. `isTop`: around it, where another app that has it asks for its own. */
function isNamed(folder: string, name: string, edits: Spare["edits"], isTop = false): boolean {
  const look = (at: string): boolean =>
    readdirSync(join(folder, at), { withFileTypes: true }).some((each) => {
      const file = join(at, each.name);
      if (each.isDirectory()) return !NOT_OF_THE_APP.test(each.name) && !(isTop && has(join(folder, file), name)) && look(file);
      if (!each.isFile() || !SAYS_IT.test(each.name) || NOT_READ.test(each.name)) return false;
      return (file in edits ? (edits[file] ?? "") : readFileSync(join(folder, file), "utf8")).includes(name);
    });
  return look("");
}
const has = (folder: string, name: string) => name in (packageAt(folder)?.dependencies ?? {});

function spareOf(app: App): Spare | undefined {
  const { dependencies = {}, scripts = {} } = packageAt(app.folder) ?? {};
  if (!["@vigiejs/sdk", "@vigiejs/adonis"].some((name) => name in dependencies)) return undefined;
  const edits = OF_ADONIS in dependencies ? withoutOtel(app.folder) : {};
  const top = topOf(app.folder);
  // Of a repository with several apps, how one starts may be said anywhere around it.
  const isAsked = (name: string) => Object.values(scripts).some((script) => script.includes(name)) || isNamed(app.folder, name, edits) || (top !== undefined && top !== app.folder && isNamed(top, name, {}, true));
  const names = [FOLLOWS, OF_ADONIS].filter((name) => name in dependencies && !isAsked(name));
  // Its files are only touched to let go of the package.
  return names.length ? { app, names, edits: names.includes(OF_ADONIS) ? edits : {} } : undefined;
}
export const spareIn = (root: string): Spare[] => appsIn(root).flatMap((app) => spareOf(app) ?? []);

/** `remove`: what the manager of the app does with a package that goes. False, and the files are what they were. */
export function letGo({ app, names, edits }: Spare, remove: (folder: string, names: readonly string[]) => boolean): boolean {
  const put = (files: Spare["edits"]) => Object.entries(files).forEach(([file, text]) => (text === null ? rmSync(join(app.folder, file), { force: true }) : writeFileSync(join(app.folder, file), text)));
  const before = Object.fromEntries(Object.keys(edits).map((file) => [file, readFileSync(join(app.folder, file), "utf8")]));
  put(edits);
  const isGone = remove(app.folder, names);
  if (!isGone) put(before);
  return isGone;
}
export const filesOf = ({ app, edits }: Spare, root: string) => ["package.json", ...Object.keys(edits)].map((file) => relative(root, join(app.folder, file)));
