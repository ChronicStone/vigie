import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { INSIDE, libraryOf } from "./scripts/notices.ts";

const root = import.meta.dirname;

/**
 * `@server/*` is the Bun runtime: ingest queue, SQLite, extension registry.
 * Server functions import it as a real module instead of a bundled copy,
 * so one process holds one instance of every piece of state, in dev and in production.
 * The build names those modules `#server/*`, which package.json resolves inside the installed package.
 */
function runtimeIsExternal(): Plugin {
  let dev = false;
  const PREFIX = "\0vigie-runtime:";
  return {
    name: "vigie-runtime-external",
    enforce: "pre",
    configResolved(config) {
      dev = config.command === "serve";
    },
    resolveId(source) {
      if (!source.startsWith("@server/")) return null;
      const file = resolve(root, "server", source.slice("@server/".length));
      // Browser code never reaches these: the Start compiler removes server function bodies. Only the dev dependency scan looks.
      if (this.environment.name === "client") return dev ? `${PREFIX}client` : null;
      return dev ? `${PREFIX}${file}` : { id: `#server/${relative(resolve(root, "server"), file)}`, external: true };
    },
    async load(id) {
      if (!id.startsWith(PREFIX)) return null;
      const file = id.slice(PREFIX.length);
      if (file === "client") return "export {};";
      // Vite's module runner would make its own copy of a project file. Hand it the module Bun already loaded.
      const module = (await import(file)) as Record<string, unknown>;
      const store = ((globalThis as Record<string, unknown>).__vigieRuntime ??= {}) as Record<string, unknown>;
      store[file] = module;
      return [`const m = globalThis.__vigieRuntime[${JSON.stringify(file)}];`, ...Object.keys(module).map((name) => (name === "default" ? "export default m.default;" : `export const ${name} = m.${name};`))].join("\n");
    },
  };
}

/**
 * The same build wherever it runs. It is for production even when the shell around it says NODE_ENV=test, as `bun test` does
 * while it packs. It renders the page shell, which runs the app: whatever that opens is never the data of the person building.
 */
function sameEverywhere(): Plugin {
  return {
    name: "vigie-same-everywhere",
    apply: "build",
    config() {
      process.env.NODE_ENV = "production";
      const folder = mkdtempSync(join(tmpdir(), "vigie-build-"));
      process.env.VIGIE_DATA_DIR = folder;
      delete process.env.VIGIE_STATE_DB;
      process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
    },
  };
}

/** The Start manifest lists every route's full path on the disk that built it. Nothing reads it, and it must not be published. */
function noBuilderPaths(): Plugin {
  return {
    name: "vigie-no-builder-paths",
    apply: "build",
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) if (chunk.type === "chunk") chunk.code = chunk.code.replaceAll(`${root}/`, "");
    },
  };
}

/** The pages are built once, here. Who installs Vigie gets them made, and none of what they are made of: that was three quarters of the wait for `npx @vigiejs/cli`. */
function pagesBringTheirOwn(): Plugin {
  return { name: "vigie-pages-bring-their-own", apply: "build", config: () => ({ ssr: { noExternal: true as const, external: ["zod"] } }) };
}

/** Every script and style also exists small, so the server never compresses while someone waits. */
function smallToo(): Plugin {
  return {
    name: "vigie-small-too",
    apply: "build",
    writeBundle({ dir }, bundle) {
      if (this.environment.name !== "client") return;
      for (const name of Object.keys(bundle)) if (/\.(js|css|svg)$/.test(name)) writeFileSync(join(dir!, `${name}.gz`), gzipSync(readFileSync(join(dir!, name)), { level: 9 }));
    },
  };
}

/** Who wrote what is inside goes out with it, at /third-party-notices.txt. And what is inside is written down, for `bun run notices`. */
function saysWhatIsInside(): Plugin {
  return {
    name: "vigie-says-what-is-inside",
    apply: "build",
    generateBundle(_, bundle) {
      const files = Object.values(bundle).flatMap((file) => (file.type === "chunk" ? Object.entries(file.modules).flatMap(([id, { renderedLength }]) => (renderedLength ? [id] : [])) : file.originalFileNames));
      const libraries = files.flatMap((file) => libraryOf(file) ?? []);
      mkdirSync(resolve(root, "dist"), { recursive: true });
      writeFileSync(INSIDE(this.environment.name), JSON.stringify([...new Set(libraries)].toSorted(), null, 2));
      if (this.environment.name === "client") this.emitFile({ type: "asset", fileName: "third-party-notices.txt", source: readFileSync(resolve(root, "THIRD_PARTY_NOTICES.md")) });
    },
  };
}

/**
 * `vigie dev`: the runtime boots inside the Vite process, so server functions and the ingest queue share one instance
 * and the app gets hot reload. A change under server/ restarts the process: its state lives in native modules.
 */
function runtimeInDev(): Plugin {
  return {
    name: "vigie-runtime-dev",
    apply: "serve",
    async configureServer(server) {
      await import(resolve(root, "server/index.ts"));
      const { handleApp } = await import(resolve(root, "server/app.ts"));
      const { watch } = await import("node:fs");
      const { stopPipeline } = await import(resolve(root, "server/ingest/pipeline.ts"));
      // What was answered 200 is written before the process goes: a restart leaves no hole in the data.
      let going = false;
      watch(resolve(root, "server"), { recursive: true }, () => {
        if (going) return;
        going = true;
        void stopPipeline(3_000).finally(() => process.exit(75));
      });
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (!path.startsWith("/api/") && path !== "/mcp" && path !== "/health") return next();
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(key, value);
        const response = await handleApp(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
        res.statusCode = response.status;
        response.headers.forEach((value: string, key: string) => {
          if (key !== "content-security-policy") res.setHeader(key, value);
        });
        if (!response.body) return void res.end();
        const reader = response.body.getReader();
        res.on("close", () => void reader.cancel());
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      });
    },
  };
}

/** What half the pages are made of comes in one file. In fifty small ones each has its own headers and is compressed alone: 40 KB more on a first visit. A chart, or what few pages have, stays apart. */
const TOGETHER = { name: "common", test: /\/web\/src\/(?:kit|lib|shell)\//, minShareCount: 35 };

export default defineConfig({
  publicDir: resolve(root, "web/public"),
  plugins: [sameEverywhere(), runtimeIsExternal(), noBuilderPaths(), pagesBringTheirOwn(), saysWhatIsInside(), smallToo(), runtimeInDev(), tanstackStart({ srcDirectory: "web/src", spa: { enabled: true, prerender: { outputPath: "/_shell", crawlLinks: false, retryCount: 0 } } }), react()],
  resolve: { alias: { "@web": resolve(root, "web/src"), "@sdk": resolve(root, "sdk/v1.ts") } },
  // Building the docs or the packages is not a change of the app.
  server: { port: Number(process.env.VIGIE_WEB_PORT ?? 5310), watch: { ignored: ["**/site/**", "**/packages/**", "**/dist/**", "**/.output/**"] } },
  // Every library is found at the start, and each server keeps its own: one found on the way to a page, or written by another server, brings a second React, and that page fails until the next reload.
  cacheDir: resolve(root, "node_modules/.vite", String(process.env.VIGIE_WEB_PORT ?? 5310)),
  optimizeDeps: { entries: ["web/src/**/*.tsx"] },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    // A page that takes a button from the kit does not bring its charts and tables along.
    rolldownOptions: { output: { codeSplitting: { groups: [TOGETHER] } }, treeshake: { moduleSideEffects: [{ test: /\/web\/src\/kit\/.*\.tsx?$/, sideEffects: false }], /* What a server function checks stays on the server. */ manualPureFunctions: ["z", "scoped"] } },
  },
});
