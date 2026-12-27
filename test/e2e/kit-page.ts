/** The page of the kit alone, built as an app is, with a browser on it. No server, no store: the pieces are looked at, not the answers. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { type Browser } from "playwright-core";
import { launch } from "./browser.ts";
import { build } from "vite";

const root = join(import.meta.dir, "../..");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };

export interface KitPage { base: string; browser: Browser; stop: () => Promise<void> }

export async function kitPage(): Promise<KitPage> {
  const dir = mkdtempSync(join(tmpdir(), "vigie-kit-"));
  const entry = join(root, "node_modules/.vigie-kit-page");
  mkdirSync(entry, { recursive: true });
  writeFileSync(join(entry, "index.html"), `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Kit</title><body style="margin:0"><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>`);
  writeFileSync(join(entry, "main.tsx"), `import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import Page from "@web/kit/page/page.tsx";
const router = createRouter({ routeTree: createRootRoute({ component: Page, notFoundComponent: Page }), history: createMemoryHistory({ initialEntries: ["/"] }) });
createRoot(document.getElementById("root")!).render(<RouterProvider router={router as never} />);
`);
  await build({ configFile: false, root: entry, logLevel: "error", plugins: [react()], resolve: { alias: { "@web": join(root, "web/src"), "@server": join(root, "server") } }, build: { outDir: dir, emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 9_000 } });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname;
      const file = join(dir, path === "/" ? "index.html" : path);
      return new Response(Bun.file(file), { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" } });
    },
  });
  const browser = await launch();
  return { base: `http://127.0.0.1:${server.port}`, browser, stop: async () => { await browser.close(); await server.stop(true); rmSync(dir, { recursive: true, force: true }); } };
}
