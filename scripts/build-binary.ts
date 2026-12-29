/**
 * Compiles Vigie to one executable: the server, the CLI, the web app and the ClickHouse profile. It needs no Bun and no
 * node_modules to run, and it reads definitions from disk. It only runs on the platform that built it.
 *
 *   bun run build && bun scripts/build-binary.ts [--outfile dist/vigie] [--no-aot]
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = join(import.meta.dir, "..");
const { values } = parseArgs({ options: { outfile: { type: "string", default: "dist/vigie" }, "no-aot": { type: "boolean", default: false } } });
const client = join(root, "dist/client");
if (!existsSync(join(client, "_shell.html"))) throw new Error("Build the web app first: bun run build");

// The server answers with the .gz beside a file when the browser takes it.
for await (const file of new Bun.Glob("**/*.{js,css,html,svg}").scan({ cwd: client, absolute: true })) {
  await Bun.write(`${file}.gz`, Bun.gzipSync(await Bun.file(file).bytes(), { level: 9 }));
}

const build = Bun.spawn(
  [
    process.execPath,
    "build",
    "--compile",
    // Definitions are TypeScript files on the user's disk. Without these flags the executable only knows the code it was built with.
    ...(values["no-aot"] ? ["--bytecode", "--format=esm", "--compile-autoload-package-json"] : ["--aot", "--aot-allow-code-from-disk"]),
    "./cli/vigie.ts",
    // Loaded by a path only known at run time (config.startEntry).
    "./dist/server/server.js",
    "--root=.",
    "--asset=dist/client",
    "--asset=deploy/clickhouse",
    "--asset=definitions",
    "--asset=demo/shop/vigie",
    "--asset=demo/shop/app",
    "--asset=demo/shop/src",
    `--outfile=${resolve(values.outfile)}`,
  ],
  { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
);
process.exit(await build.exited);
