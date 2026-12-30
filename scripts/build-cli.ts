/**
 * Makes `@vigiejs/cli`, in packages/cli: the commands for an app in `build`, for Node, Bun and Deno, and with --server the
 * server beside them in `server`, for Bun. All that they use is inside, so npm installs nothing else.
 *
 *   bun scripts/build-cli.ts [--server]     --server needs `bun run build` first
 */
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const to = join(root, "packages/cli");
type Inputs = Record<string, { bytesInOutput: number }>;
/** Answers with the code, and with the files that it was made of. */
async function bundled(folder: string, entrypoints: readonly string[], more: Partial<Bun.BuildConfig>) {
  rmSync(join(to, folder), { recursive: true, force: true });
  const { outputs, metafile, success, logs } = await Bun.build({ entrypoints: entrypoints.map((path) => join(root, path)), root, outdir: join(to, folder), splitting: true, minify: { whitespace: true, syntax: true }, metafile: true, throw: false, ...more });
  if (!success) throw new Error(logs.join("\n"));
  console.log(`${folder}: ${outputs.length} files, ${Math.round(outputs.reduce((sum, { size }) => sum + size, 0) / 1024)} KB`);
  const all = Object.values((metafile as { outputs: Record<string, { inputs: Inputs; imports: { path: string; external?: boolean }[] }> }).outputs);
  const lacks = all.flatMap(({ imports }) => imports).filter(({ path, external }) => external && !/^(?:node:|bun(?::|$))/.test(path) && !BUILT_IN.has(path)).map(({ path }) => path);
  if (lacks.length) throw new Error(`Nobody would install ${[...new Set(lacks)].join(", ")}, which ${folder} imports.`);
  return { text: outputs.map(({ path }) => readFileSync(path, "utf8")).join("\n"), inside: all.flatMap(({ inputs }) => Object.entries(inputs)).filter(([, { bytesInOutput }]) => bytesInOutput).map(([file]) => file) };
}
const BUILT_IN = new Set((await import("node:module")).builtinModules);

/** React, for the component of an app that has none. What it does in production, and nothing else of it. */
function reactInside(folder: string) {
  const parts: Record<string, Record<string, string>> = {
    react: { index: "react.production", "jsx-runtime": "react-jsx-runtime.production" },
    "react-dom": { index: "react-dom.production", client: "react-dom-client.production" },
    scheduler: { index: "scheduler.production" },
  };
  for (const [name, files] of Object.entries(parts)) {
    const [from, into] = [join(root, "node_modules", name), join(folder, name)];
    mkdirSync(into, { recursive: true });
    const { version, license } = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as Record<string, string>;
    writeFileSync(join(into, "package.json"), JSON.stringify({ name, version, license }));
    for (const [file, code] of Object.entries(files)) copyFileSync(join(from, "cjs", `${code}.js`), join(into, `${file}.js`));
  }
}

const { text, inside } = await bundled("build", ["cli/small.ts", "server/definitions/child.ts"], {
  // The one that people start, and the one that it starts to read definitions.
  target: "node",
  plugins: [{ name: "no-server", setup: (build) => void build.onLoad({ filter: /\/server\/config\.ts$/ }, () => ({ contents: readFileSync(join(root, "cli/no-server.ts"), "utf8"), loader: "ts" })) }],
  naming: { entry: "[name].js", chunk: "[name]-[hash].js" },
});
// It would work here, and fail where there is only Node.
const lost = text.match(/\bbun:\w+|\bBun\.(?!build\b|resolveSync\b|isStandaloneExecutable\b)\w+/g);
if (lost) throw new Error(`Only Bun has these, and the CLI runs on Node too: ${[...new Set(lost)].join(", ")}`);
const ofServer = inside.filter((file) => /(?:^|\/)server\/(?:state|ingest|api|auth\.|lib\/clickhouse)/.test(file));
if (ofServer.length) throw new Error(`The CLI would load a part of the server: ${ofServer.join(", ")}`);
chmodSync(join(to, "build/small.js"), 0o755);
reactInside(join(to, "build/react"));

if (process.argv.includes("--server")) {
  if (!existsSync(join(root, "dist/client/_shell.html"))) throw new Error("Build the web app first: bun run build");
  await bundled("server", ["cli/vigie.ts", "server/index.ts", "server/definitions/child.ts", "dist/server/server.js"], {
    target: "bun",
    // Each folder is where it is in the repository, and what they share is one deep: the files below are found from there.
    naming: { entry: "[dir]/[name].js", chunk: "server/[name]-[hash].js" },
  });
  for (const folder of ["dist/client", "deploy/clickhouse", "definitions", "demo/shop"]) cpSync(join(root, folder), join(to, "server", folder), { recursive: true, filter: (path) => !path.endsWith(".gz") });
  // `@vigiejs/cli/sdk` was the SDK before it had a package of its own.
  rmSync(join(to, "sdk"), { recursive: true, force: true });
  cpSync(join(root, "sdk"), join(to, "sdk"), { recursive: true });
  copyFileSync(join(root, "THIRD_PARTY_NOTICES.md"), join(to, "THIRD_PARTY_NOTICES.md"));
}
