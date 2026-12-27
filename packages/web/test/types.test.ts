/** The files that the starters write, after `vigie init`: `npm run build` of each checks their types. The starters themselves are in test/package. */
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inNext, inVite } from "../../../cli/edits.ts";

const root = join(import.meta.dir, "..");
// Inside the package, so that its own name leads to what it built.
mkdirSync(join(root, "build"), { recursive: true });
const folder = mkdtempSync(join(root, "build/starter-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** An interface, as in Next: it has no other property than those it names, so it fits no `Record`. */
const NEXT = `declare module "next" {
  interface ExperimentalConfig { clientTraceMetadata?: string[]; serverSourceMaps?: boolean; staleTimes?: { dynamic?: number } }
  export interface NextConfig { distDir?: string; reactStrictMode?: boolean; output?: "standalone" | "export"; env?: Record<string, string | undefined>; experimental?: ExperimentalConfig; compiler?: { runAfterProductionCompile?: (about: { projectDir: string; distDir: string }) => Promise<void> }; webpack?: ((config: any, about: { dev: boolean }) => any) | null }
}`;
const STARTER = `import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
};

export default nextConfig;
`;
/** What Next takes from the file, and what the plugin of another tool takes around ours. */
const TAKEN = (file: string) => `import type { NextConfig } from "next";
import config from "./${file}.ts";
export const taken: NextConfig | ((phase: string, about: { defaultConfig: NextConfig }) => NextConfig | PromiseLike<NextConfig>) = config;`;

function check(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  // Those of the starter of Next.
  writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2017", lib: ["dom", "dom.iterable", "esnext"], skipLibCheck: true, strict: true, noEmit: true, esModuleInterop: true, module: "esnext", moduleResolution: "bundler", allowImportingTsExtensions: true, isolatedModules: true, types: ["node"] }, files: Object.keys(files) }));
  const { exitCode, stdout } = Bun.spawnSync(["bunx", "tsrs", "--noEmit", "-p", folder], { cwd: root });
  return { exitCode, said: stdout.toString() };
}

test("next.config.ts of the starter, a function, one with values, and one around ours", () => {
  const typed = `import type { NextConfig } from "next";\nimport { withVigie } from "@vigiejs/web/next";\n`;
  expect(check({
    "next.d.ts": NEXT,
    "starter.ts": inNext(STARTER)!,
    "function.ts": `${typed}export default withVigie(async (phase: string): Promise<NextConfig> => ({ distDir: phase }));`,
    "values.ts": `${typed}export default withVigie({ reactStrictMode: true, experimental: { staleTimes: { dynamic: 3 } } } satisfies NextConfig);`,
    "none.ts": `${typed}export default withVigie();`,
    ...Object.fromEntries(["starter", "function", "values", "none"].map((name) => [`${name}.taken.ts`, TAKEN(name)])),
  })).toEqual({ exitCode: 0, said: "" });
}, 60_000);

test("vite.config.ts of the starter", () => {
  const starter = `import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\n\n// https://vite.dev/config/\nexport default defineConfig({\n  plugins: [react()],\n})\n`;
  expect(check({ "vite.config.ts": inVite(starter)! })).toEqual({ exitCode: 0, said: "" });
}, 60_000);
