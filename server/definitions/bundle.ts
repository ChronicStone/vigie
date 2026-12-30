import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { type ManifestJson, type Problem } from "../../sdk/json/index.ts";
import { resolved } from "./resolving.ts";

/**
 * Turns each React component into one script, with everything it uses in it. It is drawn in a frame of its own, which
 * holds nothing of Vigie: it gets its props in a message, and says how tall it is.
 */
export async function bundled(paths: Readonly<Record<string, string>>): Promise<{ components: ManifestJson["components"]; problems: Problem[] }> {
  const components: Record<string, { script: string }> = {};
  const problems: Problem[] = [];
  for (const [name, path] of Object.entries(paths)) {
    try {
      components[name] = { script: await scriptOf(path) };
    } catch (error) {
      const { errors, message } = error as { errors?: { message?: string; text?: string }[]; message?: string };
      const why = stripVTControlCharacters(errors?.[0]?.message ?? errors?.[0]?.text ?? message ?? String(error)).split("\n")[0]!.replace(/^\[\w+\] | in \S+entry\.js$/g, "");
      problems.push({ at: `components/${name}`, says: `${relative(process.cwd(), path)} cannot be built. ${why}`.trim(), fix: error instanceof NoBuilder ? "Add vite, rolldown or esbuild to your app." : "It runs in a browser, so it can use React and nothing of a server." });
    }
  }
  return { components, problems };
}

class NoBuilder extends Error {
  constructor() {
    super("Nothing here builds for a browser.");
  }
}

const REACT = ["react", "react-dom"];
/** One React for the frame: the app's own, or for an app that has none, ours. Both halves are of one version, or it draws nothing. */
function reactFor(path: string): Alias {
  const foldersOf = (names: readonly string[], from: string): Alias | undefined => {
    const found = names.map((name) => [name, resolved(`${name}/package.json`, from)] as const);
    return found.every(([, manifest]) => manifest) ? Object.fromEntries(found.map(([name, manifest]) => [name, dirname(manifest!)])) : undefined;
  };
  const here = import.meta.dirname;
  // Beside the CLI once it is packed, and among the packages of Vigie before that.
  const packed = [join(here, "react"), join(here, "../../build/react")].find((folder) => existsSync(join(folder, "scheduler")));
  const all = foldersOf(REACT, path) ?? (packed ? Object.fromEntries([...REACT, "scheduler"].map((name) => [name, join(packed, name)])) : foldersOf(REACT, import.meta.filename));
  if (!all) throw new Error(`Nothing is found at "react".`);
  return all;
}

async function scriptOf(path: string): Promise<string> {
  const alias = reactFor(path);
  const folder = mkdtempSync(join(tmpdir(), "vigie-component-"));
  try {
    const entry = join(folder, "entry.js");
    writeFileSync(entry, around(path, alias.react!, alias["react-dom"]!));
    return await build(entry, path, alias);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const PRODUCTION = { "process.env.NODE_ENV": '"production"' };
type Alias = Record<string, string>;
type Esbuild = { build(options: object): Promise<{ outputFiles: { text: string }[] }> };
type Rolldown = { build(options: object): Promise<{ output: { code: string }[] }> };

/** With Bun's own builder, or the one that the app already has: Vite brings Rolldown, and before it esbuild. */
async function build(entry: string, from: string, alias: Alias): Promise<string> {
  if ("Bun" in globalThis) {
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      format: "iife",
      minify: true,
      define: PRODUCTION,
      plugins: [{ name: "vigie-one-react", setup: (build) => void build.onResolve({ filter: /^(?:react|react-dom|scheduler)(?:\/|$)/ }, ({ path, importer }) => {
        const [name, ...inside] = path.split("/") as [string, ...string[]];
        return { path: alias[name] ? Bun.resolveSync(join(alias[name], ...inside), from) : Bun.resolveSync(path, dirname(importer)) };
      }) }],
    });
    return outputs[0]!.text();
  }
  const vite = resolved("vite/package.json", from);
  const own = async <T>(name: string) => {
    const at = resolved(name, from) ?? (vite && resolved(name, vite));
    return at ? ((await import(pathToFileURL(at).href)) as T & { default?: T }) : undefined;
  };
  const rolldown = await own<Rolldown>("rolldown");
  if (rolldown) return (await rolldown.build({ input: entry, platform: "browser", write: false, logLevel: "silent", resolve: { alias }, transform: { define: PRODUCTION }, output: { format: "iife", minify: true, codeSplitting: false } })).output[0]!.code;
  const esbuild = await own<Esbuild>("esbuild");
  if (esbuild) return (await (esbuild.build ?? esbuild.default!.build)({ entryPoints: [entry], bundle: true, platform: "browser", format: "iife", minify: true, write: false, logLevel: "silent", jsx: "automatic", alias, define: PRODUCTION })).outputFiles[0]!.text;
  throw new NoBuilder();
}

const around = (path: string, react: string, dom: string) => `
import { createElement } from ${JSON.stringify(join(react, "index.js"))};
import { createRoot } from ${JSON.stringify(join(dom, "client.js"))};
import * as module from ${JSON.stringify(path)};
const Component = module.default;
const root = createRoot(document.getElementById("root"));
addEventListener("message", ({ data, source }) => {
  if (source !== parent || !data || data.vigie !== "props") return;
  document.documentElement.style.colorScheme = data.theme;
  for (const [name, colour] of Object.entries(data.colours)) document.documentElement.style.setProperty(name, colour);
  root.render(createElement(Component, data.props));
});
new ResizeObserver(() => parent.postMessage({ vigie: "height", height: document.documentElement.offsetHeight }, "*")).observe(document.documentElement);
parent.postMessage({ vigie: "ready" }, "*");
`;
