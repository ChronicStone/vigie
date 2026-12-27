import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type Plugin } from "vite";
import { type Built, sendMaps } from "../plugin/maps.ts";
import { saidIn } from "../plugin/words.ts";
import { findLocal, KEYLESS, type Options as Every, pageOptions, pagesSend, settingsOf, takesMaps } from "../plugin/settings.ts";
import { placeOf } from "../plugin/written.ts";
import { withNuxt } from "../vite/index.ts";

export type Options = Every & {
  /**
   * False leaves the server of Nuxt alone, for one that only answers redirects. It is off by itself with `ssr: false` and
   * with `nuxt generate`. True keeps it with `ssr: false`, for a server that has an API.
   */
  server?: boolean;
};

/** What is used of Nuxt, so that the package needs nothing of it installed beside it. */
type Nuxt = {
  options: {
    rootDir: string;
    dev: boolean;
    ssr?: boolean;
    _prepare?: boolean;
    vigie?: Options;
    tracingChannel?: unknown;
    sourcemap: { client?: boolean | "hidden"; server?: boolean | "hidden" };
    app: { baseURL: string; buildAssetsDir: string; cdnURL?: string; head: { script?: Record<string, unknown>[] } };
    vite: { plugins?: unknown[] };
    build: { transpile: unknown[] };
    plugins: unknown[];
    nitro: { static?: boolean; plugins?: string[]; rollupConfig?: { plugins?: unknown[] }; virtual?: Record<string, string>; tracingChannel?: unknown };
  };
  hook(name: string, run: (...args: never[]) => unknown): void;
};
type Nitro = { options: { output: { serverDir: string } }; hooks: { hook(name: string, run: () => unknown): void } };

const HERE = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * `modules: ["@vigiejs/web/nuxt"]`, with its options in `vigie: {}` when there are any. Nuxt says itself what its server
 * does, on channels that it leaves off: they are turned on and listened to, and nothing of it is wrapped.
 */
export default async function vigieModule(inline: Options, nuxt: Nuxt) {
  const { options } = nuxt;
  const { rootDir, dev, app } = options;
  const { server = options.ssr !== false && !options.nitro.static, ...given } = { ...options.vigie, ...inline };
  const settings = settingsOf(given, process.env, { root: rootDir, mode: dev ? "development" : "production" });
  if (options._prepare) return;
  if (dev) settings.url ??= await findLocal();
  if (!settings.url) return console.warn(dev ? "vigie: no Vigie runs on this machine and VIGIE_URL is not set, so nothing is sent." : "vigie: VIGIE_URL is not set, so this build sends nothing.");

  const sends = pagesSend(settings);
  if (dev && !sends) console.warn(`vigie: ${KEYLESS}.`);

  const ownMaps = !dev && takesMaps(settings) && !options.sourcemap.client;
  if (ownMaps) options.sourcemap.client = "hidden";
  const folder = app.buildAssetsDir.replace(/^\/|\/$/g, "");
  const { plugin, build, page } = withNuxt({ settings, ownMaps, folder, say: (line) => console.info(line) });
  (options.vite.plugins ??= []).push(plugin as Plugin);

  if (sends) listenInPages();
  if (server) listenOnServer();

  function listenInPages() {
    // Before everything else of the page: it is there to say so when the app does not load.
    const about = { id: "vigie", "data-options": JSON.stringify(dev ? { ...pageOptions(settings), written: placeOf(`${app.baseURL.replace(/\/$/, "")}/${folder}/`) } : pageOptions(settings, build)), tagPriority: "critical" };
    const src = `${(app.cdnURL || app.baseURL).replace(/\/$/, "")}/${folder}/${page.name}`;
    (app.head.script ??= []).unshift(dev ? { ...about, innerHTML: page.code } : { ...about, src, defer: true });
    options.build.transpile.push("@vigiejs/web");
    options.plugins.unshift({ src: join(HERE, "nuxt", "page.js"), mode: "client" });
  }

  function listenOnServer() {
    options.tracingChannel ||= { nuxt: true };
    (options.nitro.virtual ??= {})["#vigie"] = `export default ${JSON.stringify(pageOptions(settings, dev ? undefined : build))}`;
    (options.nitro.plugins ??= []).push(join(HERE, "nuxt", "server.js"));
    // The routes of the server do not pass by Vite.
    ((options.nitro.rollupConfig ??= {}).plugins ??= []).push({
      name: "vigie:words",
      transform(code: string, id: string) {
        const words = /\.[cm]?[jt]s$/.test(id) ? saidIn(code, id) : "";
        return words ? { code: code + words, map: null } : null;
      },
    });
    // The files that run are made by Nitro, after Vite.
    if (!dev && takesMaps(settings))
      nuxt.hook("nitro:init", (nitro: Nitro) => {
        nitro.hooks.hook("compiled", async () => {
          const maps = mapsIn(nitro.options.output.serverDir);
          const { sent, problem } = await sendMaps(maps, { url: settings.url!, token: settings.token, release: settings.release, build, root: rootDir });
          if (sent) console.info(`vigie: ${settings.service} · server · ${sent} source maps sent`);
          if (problem) console.warn(`vigie: the source maps of the server were not sent, so its stacks stay as they are. ${problem}`);
        });
      });
  }
}
// Nuxt reads this to know that `vigie: {}` in its config is for this module.
vigieModule.getMeta = () => Promise.resolve({ name: "@vigiejs/web", configKey: "vigie" });

function mapsIn(folder: string, root = folder): Built[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (name === "node_modules") return [];
    if (statSync(path).isDirectory()) return mapsIn(path, root);
    return name.endsWith(".map") ? [{ folder: root, file: relative(root, path).replaceAll("\\", "/").slice(0, -".map".length), map: readFileSync(path, "utf8") }] : [];
  });
}
