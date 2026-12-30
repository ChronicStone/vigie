import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { loadEnv, type Plugin, type ResolvedConfig, type Rolldown } from "vite";
import { driversIn } from "../plugin/drivers.ts";
import { codeOf, mentions, NAMES, type Program, type Side, takeOver } from "../plugin/hooks.ts";
import { type Built, sendMaps } from "../plugin/maps.ts";
import { svelteRoutes } from "../plugin/routes.ts";
import { PAGE as CODE, tagOf } from "../plugin/tag.ts";
import { followApp, followTasks, type Nitro as WithTasks } from "../plugin/tasks.ts";
import { saidIn, wordsIn } from "../plugin/words.ts";
import { answers, placeOf } from "../plugin/written.ts";
import { findLocal, keyNow, KEYLESS, LATER, type Options, pageOptions, pagesSend, packageOf, type Settings, settingsOf, takesMaps, WAITING } from "../plugin/settings.ts";
import { putIn } from "../server/head.ts";

export type { Options } from "../plugin/settings.ts";

/** Everything that this makes, for the build. `file/` are the files of this package. */
const OWN = "\0vigie:";
const PAGE = "virtual:vigie/page";
const CHOSEN = "const route = match.route;";
const HERE = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * What people see of this app, in Vigie: `plugins: [vigie()]`, and nothing in the code. Where Vigie is comes from
 * `VIGIE_URL` and `VIGIE_BROWSER_KEY`. A Vigie that runs on this machine is found by itself.
 */
export function vigie(options: Options = {}): Plugin {
  return pluginOf(options).plugin;
}
/** Nitro makes the server of TanStack Start and of SolidStart, and asks each plugin what it adds. */
type Nitro = WithTasks & { options: { rootDir: string; dev: boolean; node: boolean; traceDeps?: (string | RegExp)[] } };
type Own = { settings: Settings; ownMaps: boolean; /** Nuxt keeps the lines of Vite to itself. */ say: (line: string) => void; /** Where the files of the app are, in what is published. */ folder: string };
/** Nuxt has its own way for the page and for the server. The files of the app are the same. */
export const withNuxt = (own: Own) => pluginOf({}, own);

function pluginOf(options: Options, nuxt?: Own) {
  let settings: Settings;
  let config: ResolvedConfig;
  /** The app has a page of its own in its files. If not, something on a server writes it. */
  let hasHtml = false;
  let ownMaps = nuxt?.ownMaps ?? false;
  /** Words of an address that no code writes: where the files are, and what the pages of an app of many are called. */
  let places: string[] = [];
  let svelte: { routes: string[]; follows: boolean; hasApi: boolean } | undefined;
  /** One for each build, so that a stack finds the maps of its own files. */
  const build = createHash("sha256").update(`${Date.now()}${Math.random()}`).digest("hex").slice(0, 12);
  const pageName = `vigie-${createHash("sha256").update(CODE.late).digest("hex").slice(0, 8)}.js`;
  /** Where a wrapped package was asked from: that is where it is. */
  const askedBy = new Map<string, string>();
  const found = new Set<string>();
  /** Some page of the app stays out. Until its router has said which, nothing is said of any. */
  let hides = false;
  const isBuild = () => config.command === "build";
  const told = () => (isBuild() ? pageOptions(settings, build) : { ...pageOptions(settings), written: placeOf(config.base) });
  const forPage = (html = "") => ({ ...told(), words: [...new Set([...(settings.words ?? []), ...places, ...wordsIn(html)])] });
  const sideOf = ({ config: { consumer } }: { config: { consumer: string } }): Side => (consumer === "client" ? "page" : "server");
  const file = () => posix.join(nuxt?.folder ?? config.build.assetsDir, pageName);

  const plugin: Plugin & { nitro: { name: string; setup(nitro: Nitro): void } } = {
    name: "vigie",
    enforce: "post",
    nitro: {
      name: "vigie",
      // Packed into the file of the app, a database driver has no name left, and the SDK would not know it.
      setup(nitro) {
        const { options } = nitro;
        const { dependencies } = packageOf(options.rootDir);
        if (options.node && !options.dev && dependencies?.["@vigiejs/sdk"]) (options.traceDeps ??= []).push(...driversIn(dependencies));
        // A task may run before anyone asks for a page, which is what opens the way to Vigie.
        const opens = () => Boolean(settings.url) && `import { open } from ${JSON.stringify(join(HERE, "server/send.js"))};\nopen(${JSON.stringify(forPage())});`;
        followTasks(nitro, HERE, opens);
        followApp(nitro, HERE, opens);
      },
    },

    async config(user, { command, mode }) {
      const root = user.root ?? process.cwd();
      const written = nuxt ? {} : loadEnv(mode, typeof user.envDir === "string" ? user.envDir : root, "VIGIE_");
      settings = nuxt?.settings ?? settingsOf(options, { ...written, ...process.env }, { root, mode });
      if (command === "serve") {
        settings.url ??= await findLocal();
        // What renders the pages runs in this process while one writes them, and reads its key where a server does.
        if (written.VIGIE_KEY) process.env.VIGIE_KEY ??= written.VIGIE_KEY;
      }
      // SvelteKit follows its own requests, once it is told to. An app that has its own OpenTelemetry has this file.
      const kit = packageOf(root);
      if (kit.dependencies?.["@sveltejs/kit"] ?? kit.devDependencies?.["@sveltejs/kit"]) svelte = { routes: svelteRoutes(root), follows: Boolean(settings.url) && !["js", "ts"].some((ending) => existsSync(join(root, `src/instrumentation.server.${ending}`))), hasApi: isThere("@opentelemetry/api", root) };
      if (!nuxt) ownMaps = command === "build" && takesMaps(settings) && user.build?.sourcemap === undefined;
      return {
        // So that Vue says which element was not the same, and not only that there was one.
        define: { __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "true", ...(svelte?.follows && { __SVELTEKIT_SERVER_TRACING_ENABLED__: "true" }) },
        // Made, sent to Vigie, and taken away: no page ever names one.
        ...(ownMaps && !nuxt && { build: { sourcemap: "hidden" as const } }),
      };
    },

    configResolved(resolved) {
      config = resolved;
      const { input } = (config.environments.client?.build ?? config.build).rolldownOptions ?? {};
      const inputs = typeof input === "string" ? [input] : Object.values(input ?? {});
      hasHtml = nuxt ? true : inputs.length ? inputs.some((name) => name.endsWith(".html")) : config.appType !== "custom" && existsSync(join(config.root, "index.html"));
      places = [config.build.assetsDir, config.base, ...inputs.filter((name) => name.endsWith(".html")).map((name) => relative(config.root, resolve(config.root, name)).replace(/\.html$/, ""))].flatMap((path) => path.split(/[\\/]/)).filter((part) => /^[\w-]+$/.test(part));
      if (!hasHtml) keyNow(settings);
      if (!isBuild() && !nuxt && settings.url && !pagesSend(settings)) config.logger.warn(`vigie: ${KEYLESS}.`);
      if (!settings.url) config.logger.warn(isBuild() ? "vigie: VIGIE_URL is not set, so this build sends nothing." : "vigie: no Vigie runs on this machine and VIGIE_URL is not set, so nothing is sent.");
    },

    configureServer: answers,

    resolveId(source, importer) {
      if (source === PAGE) return `${OWN}page`;
      if (source.startsWith(OWN)) return source;
      if (!importer?.startsWith(OWN)) return null;
      const from = importer.slice(OWN.length);
      if (source.startsWith(".")) return `${OWN}${posix.join("file", from.startsWith("file/") ? posix.dirname(from.slice("file/".length)) : "hook", source)}`;
      return this.resolve(source, askedBy.get(from) ?? join(config.root, "index.html"), { skipSelf: true });
    },

    load(id) {
      if (!id.startsWith(OWN)) return null;
      const name = id.slice(OWN.length);
      if (name === "svelte") return `import "${OWN}server";\n${svelte?.hasApi ? `export * from "@opentelemetry/api";\nexport { trace } from "${OWN}file/server/svelte.js";` : `export * from "${OWN}file/server/svelte.js";`}`;
      if (name === "page" && hasHtml) return isBuild() ? `import "${OWN}file/page/${settings.inline ? "bundled" : "strict"}.js";` : "";
      if (name === "page") {
        const [file, start, options] = svelte ? ["named", "startNamed", { ...told(), routes: svelte.routes }] : ["start", "start", forPage()];
        return `import { begin } from "${OWN}file/page/alone.js";\nconst options = ${JSON.stringify(options)};\nbegin(options, (failed) => import("${OWN}file/page/${file}.js").then(({ ${start} }) => ${start}(${svelte ? "options" : ""}), failed));`;
      }
      if (name === "server") return `import { open } from "${OWN}file/server/send.js";\nopen(${JSON.stringify(forPage())});`;
      if (name.startsWith("file/")) return readFileSync(join(HERE, name.slice("file/".length)), "utf8");
      const [, side, from] = /^hook\/(page|server)\/(.+)$/.exec(name) as unknown as [string, Side, string];
      // First, so that it watches before anything of the app runs.
      return `import "${side === "page" ? PAGE : `${OWN}server`}";\n${codeOf(from, side)}`;
    },

    transform(code, id) {
      // What the page of the app loads, as Vite writes it. One that loads nothing stays so.
      const isPage = isBuild() && id.endsWith(".html") && Boolean(code.trim());
      if (!settings.url || id.startsWith(OWN) || !(isPage || /\.(?:[cm]?[jt]sx?|vue|svelte)(?:$|\?)/.test(id))) return null;
      const side = sideOf(this.environment);
      if (side === "page" && !pagesSend(settings)) return null;
      hides ||= /\bvigie:\s*(?:false|!1)\b/.test(code);
      const words = saidIn(code, id);
      if (nuxt && side === "server") return words ? { code: code + words, map: null } : null;
      if (side === "server" && svelte?.follows && id.includes("@sveltejs/kit/") && code.includes("import('@opentelemetry/api')")) return { code: code.replace("import('@opentelemetry/api')", `import("${OWN}svelte")`), map: null };
      // SolidStart chooses the route of its API in a file of its own, and tells nobody.
      if (side === "server" && id.includes("@solidjs/start/") && code.includes(CHOSEN)) return { code: code.replace(CHOSEN, `${CHOSEN} globalThis[Symbol.for("vigie.solid")]?.(route);`), map: null };
      const isEntry = side === "page" && !nuxt && isBuild() && this.getModuleInfo(id)?.isEntry;
      const taken = mentions(side).test(code)
        ? takeOver(code, this.parse(code) as Program, side, (from) => {
            found.add(from);
            if (!askedBy.has(`hook/${side}/${from}`)) askedBy.set(`hook/${side}/${from}`, id);
            return `${OWN}hook/${side}/${from}`;
          })
        : undefined;
      return taken || isEntry || words ? { code: `${isEntry ? `import "${PAGE}";` : ""}${taken ?? code}${words}`, map: null } : null;
    },

    transformIndexHtml(html) {
      if (!pagesSend(settings)) return;
      // Before the app, to say so when it does not load, and what is heavy only once the page is there.
      return putIn(html, isBuild() ? tagOf(forPage(html), `${config.base || "./"}${file()}`, settings.inline, hides ? " data-apart" : "") : tagOf(forPage(html)));
    },

    generateBundle() {
      if (pagesSend(settings) && hasHtml && sideOf(this.environment) === "page") this.emitFile({ type: "asset", fileName: file(), source: CODE.late });
    },

    // When the files are written, and not before: until then others still add lines to them, and to their maps.
    writeBundle: {
      order: "post",
      async handler({ dir = config.build.outDir }, bundle) {
        const side = sideOf(this.environment);
        // Nitro makes other files of these.
        if (!settings.url || (nuxt && side === "server")) return;
        const maps = takesMaps(settings) ? mapsOf(bundle, resolve(config.root, dir)) : [];
        if (ownMaps) await Promise.all(maps.map(({ file }) => rm(resolve(config.root, dir, `${file}.map`), { force: true })));
        const { sent, left, problem } = maps.length ? await sendMaps(maps, { url: settings.url, token: settings.token, release: settings.release, build, root: config.root }) : { sent: 0 };
        const what = [...new Set([...found].map((name) => NAMES[name]).filter(Boolean))].join(", ");
        const size = side !== "page" ? "" : settings.key === LATER ? WAITING : pagesSend(settings) ? `${sizeOf(CODE.late)} once the page is there` : KEYLESS;
        const says = [`vigie: ${settings.service}`, what, size, sent && `${sent} source maps sent${ownMaps ? ", none published" : ""}`, settings.maps && !takesMaps(settings) && "no VIGIE_DEPLOY_TOKEN, so stacks stay minified"].filter(Boolean).join(" · ");
        if (nuxt) nuxt.say(says);
        else this.environment.logger.info(says);
        if (problem) this.environment.logger.warn(`vigie: ${left} were not sent, so stacks stay minified. ${problem}`);
      },
    },
  };
  return { plugin, build, page: pageName, hides: () => hides };
}

const sizeOf = (code: string) => `${(gzipSync(code).length / 1000).toFixed(1)} kB`;

function isThere(name: string, root: string) {
  try {
    createRequire(join(root, "package.json")).resolve(name);
    return true;
  } catch {
    return false;
  }
}

function mapsOf(bundle: Rolldown.OutputBundle, folder: string): Built[] {
  return Object.entries(bundle).flatMap(([name, one]) => (one.type === "asset" && name.endsWith(".map") ? [{ folder, file: name.slice(0, -".map".length), map: typeof one.source === "string" ? one.source : new TextDecoder().decode(one.source) }] : []));
}

export default vigie;
