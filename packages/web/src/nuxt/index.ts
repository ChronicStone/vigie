import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type Plugin } from "vite";
import { type Built, sendMaps } from "../plugin/maps.ts";
import { tagOf } from "../plugin/tag.ts";
import { followTasks, type Nitro as WithTasks } from "../plugin/tasks.ts";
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
    app: { baseURL: string; buildAssetsDir: string; cdnURL?: string };
    vite: { plugins?: unknown[] };
    build: { transpile: unknown[] };
    plugins: unknown[];
    nitro: { static?: boolean; plugins?: string[]; rollupConfig?: { plugins?: unknown[] }; virtual?: Record<string, string | (() => string)>; tracingChannel?: unknown };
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
  const { plugin, build, page, hides } = withNuxt({ settings, ownMaps, folder, say: (line) => console.info(line) });
  (options.vite.plugins ??= []).push(plugin as Plugin);

  if (sends) listenInPages();
  if (server) listenOnServer();

  /** A plugin of the server, and what it reads. A server that only draws the pages of a build has them too. */
  function onNitro(name: "server" | "tag", reads: () => string) {
    (options.nitro.virtual ??= {})[`#vigie-${name}`] = reads;
    (options.nitro.plugins ??= []).push(join(HERE, "nuxt", `${name}.js`));
  }

  function listenInPages() {
    const src = `${(app.cdnURL || app.baseURL).replace(/\/$/, "")}/${folder}/${page}`;
    const tag = dev ? tagOf({ ...pageOptions(settings), written: placeOf(`${app.baseURL.replace(/\/$/, "")}/${folder}/`) }) : tagOf(pageOptions(settings, build), src, settings.inline);
    // Read when the files of the pages are there: they say whether one of them stays out.
    onNitro("tag", () => `export const tag = ${JSON.stringify(tag)}, isPublic = ${settings.addresses === "public"}, hides = ${hides()};`);
    options.build.transpile.push("@vigiejs/web");
    options.plugins.unshift({ src: join(HERE, "nuxt", "page.js"), mode: "client" }, { src: join(HERE, "nuxt", "route.js"), mode: "server" });
  }

  function listenOnServer() {
    options.tracingChannel ||= { nuxt: true };
    onNitro("server", () => `export default ${JSON.stringify(pageOptions(settings, dev ? undefined : build))};`);
    // The routes of the server do not pass by Vite.
    ((options.nitro.rollupConfig ??= {}).plugins ??= []).push({
      name: "vigie:words",
      transform(code: string, id: string) {
        const words = /\.[cm]?[jt]s$/.test(id) ? saidIn(code, id) : "";
        return words ? { code: code + words, map: null } : null;
      },
    });
    nuxt.hook("nitro:init", (nitro: WithTasks) => followTasks(nitro, HERE));
    // The files that run are made by Nitro, after Vite.
    if (!dev && takesMaps(settings))
      nuxt.hook("nitro:init", (nitro: Nitro) => {
        nitro.hooks.hook("compiled", async () => {
          const maps = mapsIn(nitro.options.output.serverDir);
          const { sent, left, problem } = await sendMaps(maps, { url: settings.url!, token: settings.token, release: settings.release, build, root: rootDir });
          if (sent) console.info(`vigie: ${settings.service} · server · ${sent} source maps sent`);
          if (problem) console.warn(`vigie: ${left} of the server were not sent, so its stacks stay as they are. ${problem}`);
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
