import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import { type Built, sendMaps } from "../plugin/maps.ts";
import { nextRoutes } from "../plugin/routes.ts";
import { wordsUnder } from "../plugin/words.ts";
import { findLocal, keyNow, KEYLESS, type Options, pageOptions, pagesSend, settingsOf, takesMaps } from "../plugin/settings.ts";
import { register } from "./register.ts";

export { register } from "./register.ts";
export type { Options } from "../plugin/settings.ts";

/** What is used of the configuration of Next. */
type Config = { env?: Record<string, string | undefined>; distDir?: string; productionBrowserSourceMaps?: boolean; instrumentationClientInject?: string[]; compiler?: { runAfterProductionCompile?: (about: { projectDir: string; distDir: string }) => Promise<void> }; experimental?: Record<string, unknown> & { clientTraceMetadata?: string[] } } & Record<string, unknown>;
/** The configuration, or what a function that gives one gives. */
type ConfigOf<Given> = Given extends (...about: never[]) => infer Made ? Awaited<Made> : Given;
const SERVES = ["phase-production-server", "phase-development-server"];
const BUILDS = "phase-production-build";

/** `export default withVigie(nextConfig)`. Next follows itself, so this listens to it and adds what only a browser knows. */
export function withVigie<Given extends object = object>(given?: Given, options: Options = {}): (phase: string, about: unknown) => Promise<ConfigOf<Given>> {
  // The type of theirs goes in and comes out: that of Next is an interface, which fits nothing that is written here.
  return async (phase, about) => (await withOurs((typeof given === "function" ? await (given as (phase: string, about: unknown) => unknown)(phase, about) : (given ?? {})) as Config, options, phase)) as ConfigOf<Given>;
}
async function withOurs(config: Config, options: Options, phase: string): Promise<Config> {
  const root = process.cwd();
  const isDev = phase === "phase-development-server";
  const settings = settingsOf(options, process.env, { root, mode: isDev ? "development" : "production" });
  keyNow(settings);
  if (isDev) settings.url ??= await findLocal();
  if (!settings.url) {
    if (phase === BUILDS) console.warn("vigie: VIGIE_URL is not set, so this build sends nothing.");
    return config;
  }
  // One for every process of this build, and written down for the server that runs it, which may not have the code.
  const mark = join(root, config.distDir ?? ".next", "vigie.json");
  const said = SERVES.includes(phase) && !isDev && existsSync(mark) ? (JSON.parse(readFileSync(mark, "utf8")) as { build?: string; words?: string[] }) : undefined;
  const build = phase === BUILDS ? (process.env.VIGIE_BUILD ??= Date.now().toString(36)) : said?.build;
  // Read once: a build has many processes, and each reads its configuration.
  const read = () => JSON.stringify([...new Set([...(settings.words ?? []), ...wordsUnder(root)])]);
  const words = said?.words ?? (JSON.parse(phase === BUILDS ? (process.env.VIGIE_WORDS ??= read()) : read()) as string[]);
  const page = { ...pageOptions(settings, build), words, routes: nextRoutes(root) };
  const own = ["", "src"].some((folder) => ["ts", "js", "mjs"].some((ending) => existsSync(join(root, folder, `instrumentation.${ending}`))));
  if (SERVES.includes(phase) && !own) register(page);
  const sends = pagesSend(settings);
  if (!sends && (isDev || phase === BUILDS)) console.warn(`vigie: ${KEYLESS}.`);
  const canInject = sends && knowsInject(root);
  if (phase === BUILDS && sends && !canInject) console.warn('vigie: this Next does not load the browser part by itself. Add instrumentation-client.ts with: import "@vigiejs/web/next/page"');
  const ownMaps = phase === BUILDS && takesMaps(settings) && !config.productionBrowserSourceMaps;
  const after = config.compiler?.runAfterProductionCompile;
  return {
    ...config,
    env: { ...config.env, VIGIE_PAGE: JSON.stringify(page) },
    ...(canInject && { instrumentationClientInject: ["@vigiejs/web/next/page", ...(config.instrumentationClientInject ?? [])] }),
    // The trace of a page that was rendered for this person, for the browser to go on with.
    experimental: { ...config.experimental, clientTraceMetadata: [...new Set([...(config.experimental?.clientTraceMetadata ?? []), "traceparent"])], ...(phase === BUILDS && takesMaps(settings) && { serverSourceMaps: config.experimental?.serverSourceMaps ?? true }) },
    ...(ownMaps && { productionBrowserSourceMaps: true }),
    compiler: {
      ...config.compiler,
      async runAfterProductionCompile(where) {
        await after?.(where);
        await writeFile(join(where.distDir, "vigie.json"), JSON.stringify({ build, words }));
        if (!takesMaps(settings)) return console.info(`vigie: ${settings.service} · no VIGIE_DEPLOY_TOKEN, so stacks stay minified`);
        const all = ["static", "server"].flatMap((folder) => mapsIn(join(where.distDir, folder), where.distDir));
        // Those of the styles hold their code too, and lead to no error.
        const maps = all.filter(({ file }) => file.endsWith(".js"));
        const { sent, left, problem } = await sendMaps(maps, { url: settings.url!, token: settings.token, release: settings.release, build: build!, root: where.projectDir });
        if (ownMaps) await Promise.all(all.filter(({ file }) => file.startsWith("static/")).map(({ file }) => rm(join(where.distDir, `${file}.map`), { force: true })));
        console.info(`vigie: ${settings.service} · Next.js · ${sent} source maps sent${ownMaps ? ", none published" : ""}`);
        if (problem) console.warn(`vigie: ${left} were not sent, so stacks stay minified. ${problem}`);
      },
    },
  };
}
function knowsInject(root: string) {
  try {
    return readFileSync(createRequire(join(root, "package.json")).resolve("next/dist/server/config-schema.js"), "utf8").includes("instrumentationClientInject");
  } catch {
    return false;
  }
}

function mapsIn(folder: string, root: string): Built[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return mapsIn(path, root);
    return name.endsWith(".map") ? [{ folder: root, file: relative(root, path).split(sep).join("/").slice(0, -".map".length), map: readFileSync(path, "utf8") }] : [];
  });
}

export default withVigie;
