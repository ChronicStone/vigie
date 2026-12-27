/** What watches an app already, before Vigie comes, and the lines that add Vigie beside it. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homepage } from "../package.json";
import { type App, packageAt } from "./apps.ts";
import { AGENTS, BRINGS_OTEL, SENTRY, SENTRY_WITH_OTEL, SET_BY_VARIABLES } from "../sdk/setup.ts";
import { inScript, valuesIn, wayOf } from "./edits.ts";

export type Watching = {
  /** As people call it: "OpenTelemetry", "Sentry 10". */
  by: string;
  /** What Vigie would take the place of. False: it brings none, and both can follow the app. */
  follows: boolean;
  /** The file where it starts, when it was found. */
  file?: string;
  /** What to write there. */
  lines: string;
  /** What is good to know of this one. */
  more?: string;
  /** The lines are there already. */
  isIn?: boolean;
};
export const BESIDE = `${homepage}/docs/install/beside`;

const STARTS = /new\s+NodeSDK\s*\(|new\s+(?:Node|Basic)?TracerProvider\s*\(|registerOTel\s*\(|Sentry\.init\s*\(|from\s*["'](?:dd-trace|newrelic|elastic-apm-node)|require\(\s*["'](?:dd-trace|newrelic|elastic-apm-node)/;
const NAMES = ["instrumentation", "instrument", "sentry.server.config", "tracing", "telemetry", "opentelemetry", "otel", "tracer", "apm", "main", "index", "server", "app"];
const FOLDERS = ["", "src", "lib", "config", "server"];
const ENDINGS = ["ts", "mts", "js", "mjs", "cjs"];

/** The file that starts it: one that a script loads first, or one with a name that people give it. */
function fileOf(folder: string, scripts: Record<string, string>) {
  const loaded = Object.values(scripts).flatMap((script) => [...script.matchAll(/(?:--import|--require|-r|--preload)[= ]+(\.?\.?\/?[\w./-]+)/g)].map(([, path]) => path!.replace(/^\.\//, "")));
  const all = [...loaded.flatMap((path) => [path, ...ENDINGS.map((ending) => `${path}.${ending}`)]), ...FOLDERS.flatMap((inside) => NAMES.flatMap((name) => ENDINGS.map((ending) => join(inside, `${name}.${ending}`))))];
  return all.find((path) => existsSync(join(folder, path)) && !path.includes("node_modules") && /\.[cm]?[jt]s$/.test(path) && STARTS.test(readFileSync(join(folder, path), "utf8")));
}

/** The version that is installed, else the one that is asked for. */
function majorOf(folder: string, name: string, asked: string) {
  const file = join(folder, "node_modules", name, "package.json");
  const said = existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { version?: string }).version ?? asked) : asked;
  return Number(/\d+/.exec(said)?.[0] ?? 0);
}

const importing = (names: string) => `import { ${names} } from "@vigiejs/sdk/spans";`;

/** In their words when they were found: what they have now, inside what Vigie adds. */
function ofOtel(text: string | undefined): string {
  const { traceExporter, spanProcessors, spanProcessor } = text ? valuesIn(text, ["traceExporter", "spanProcessors", "spanProcessor"]) : {};
  if (spanProcessors) return `${importing("vigieSpans")}\n\nspanProcessors: ${/^\[[\s\S]*\]$/.test(spanProcessors) ? spanProcessors.replace(/,?\s*\]$/, ", vigieSpans()]") : `[...${spanProcessors}, vigieSpans()]`},`;
  if (spanProcessor) return `${importing("vigieSpans")}\n\nspanProcessors: [${spanProcessor}, vigieSpans()],`;
  if (traceExporter) return `${importing("alsoToVigie")}\n\ntraceExporter: alsoToVigie(${traceExporter}),`;
  return `${importing("alsoToVigie")}\n\ntraceExporter: alsoToVigie(yours),`;
}

/** One word of `import` in a file written with `require`, and Node reads all of it as the other kind: the app does not start. */
function inTheirForm(found: Watching, folder: string): Watching {
  const { file } = found;
  const way = file && file !== "package.json" ? wayOf(file, readIn(folder, file) ?? "") : undefined;
  const isCommon = way ? way === "require" : packageAt(folder)?.type !== "module" && !existsSync(join(folder, "tsconfig.json"));
  return isCommon ? { ...found, lines: found.lines.replace(/^import (\{.+\}) from ("@vigiejs\/sdk\/spans");/, "const $1 = require($2);") } : found;
}
const readIn = (folder: string, file: string) => (existsSync(join(folder, file)) ? readFileSync(join(folder, file), "utf8") : undefined);

/** Undefined when nothing watches it, or when Vigie does already. */
export function watching(app: App): Watching | undefined {
  const found = look(app);
  return found && inTheirForm(found, app.folder);
}
function look({ folder, kind }: App): Watching | undefined {
  const { dependencies = {}, scripts = {} } = packageAt(folder) ?? {};
  const names = Object.keys(dependencies);
  const main = join(folder, "src/main.ts");
  // An app that an earlier `vigie init` starts with ours.
  const mine = Object.values(scripts).some((script) => script.includes("@vigiejs/sdk/register")) || (kind === "nest" && existsSync(main) && readFileSync(main, "utf8").includes("@vigiejs/nestjs/register"));
  // The pages of these are built, and Nuxt and Nitro say themselves what their server does: nothing there is in anybody's way.
  if (kind === "vite" || kind === "nuxt" || mine) return undefined;
  const file = fileOf(folder, scripts);
  const text = file && readFileSync(join(folder, file), "utf8");
  if (text?.includes("@vigiejs/sdk/spans")) return { by: "What watches this app", follows: true, file, lines: "", isIn: true };
  const start = scripts.start ?? scripts.dev ?? "node server.js";
  const first = kind === "nest" ? `import "@vigiejs/nestjs/register";` : `"start": ${JSON.stringify(inScript(start) === start ? `node --import @vigiejs/sdk/register ${start.replace(/^node\s+/, "")}` : inScript(start))}`;

  if (names.includes("@vercel/otel")) return { by: "@vercel/otel", follows: true, file: file ?? "instrumentation.ts", lines: text && valuesIn(text, ["spanProcessors"]).spanProcessors ? ofOtel(text) : `${importing("vigieSpans")}\n\nregisterOTel({\n  // what you have, and:\n  spanProcessors: ["auto", vigieSpans()],\n});` };
  const sentry = names.find((name) => SENTRY.test(name));
  if (sentry) {
    const major = majorOf(folder, sentry, dependencies[sentry]!);
    const by = `Sentry${major ? ` ${major}` : ""}`;
    if (SENTRY_WITH_OTEL.includes(major)) return { by, follows: true, file, lines: `${importing("vigieSpans")}\n\nSentry.init({\n  // what you have, and:\n  openTelemetrySpanProcessors: [vigieSpans()],\n});`, more: "Vigie gets the requests that Sentry keeps: with tracesSampleRate at 0.2, one in five." };
    if (kind === "next" && major > 10) return { by, follows: true, file, lines: "", more: `In Next.js it follows the server by itself and lets nobody else listen, so the requests stay there. Vigie has the pages, their visits and their errors: ${BESIDE}#sentry` };
    return { by, follows: false, file: kind === "nest" ? "src/main.ts" : "package.json", lines: first };
  }
  const agent = names.find((name) => Object.hasOwn(AGENTS, name));
  if (agent) return { by: AGENTS[agent]!, follows: false, file: kind === "nest" ? "src/main.ts" : "package.json", lines: first, more: "Both follow the app then, and it sees each call that sends to Vigie as one of the app." };
  // The package of Adonis finds its own config/otel.ts, and says there what to add.
  if (names.some((name) => BRINGS_OTEL.test(name) && name !== "@adonisjs/otel") || (text && /NodeSDK|TracerProvider/.test(text))) return { by: "OpenTelemetry", follows: true, file, lines: ofOtel(text) };
  // An earlier `vigie init` that found no script to change installed this one, and nothing loads it.
  const isUnused = (name: string) => name === "@opentelemetry/auto-instrumentations-node" && "@vigiejs/sdk" in dependencies && !Object.values(scripts).some((script) => script.includes(name));
  const distribution = names.find((name) => SET_BY_VARIABLES.test(name) && !isUnused(name));
  if (distribution) return { by: distribution === "@opentelemetry/auto-instrumentations-node" ? "OpenTelemetry" : distribution, follows: true, lines: "", more: `It is set by variables, which know one address. How to send to two: ${BESIDE}#set-by-variables` };
  return undefined;
}
