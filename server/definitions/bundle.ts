import { dirname, relative } from "node:path";
import { type ManifestJson, type Problem } from "../../sdk/json/index.ts";

const ENTRY = "vigie:component";
const REACT = /^react(?:-dom)?(?:\/|$)/;

/**
 * Turns each React component into one script, with everything it uses in it. It is drawn in a frame of its own, which
 * holds nothing of Vigie: it gets its props in a message, and says how tall it is.
 */
export async function bundled(paths: Readonly<Record<string, string>>): Promise<{ components: ManifestJson["components"]; problems: Problem[] }> {
  const components: Record<string, { script: string }> = {};
  const problems: Problem[] = [];
  for (const [name, path] of Object.entries(paths)) {
    const built = await Bun.build({
      entrypoints: [ENTRY],
      target: "browser",
      format: "iife",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
      throw: false,
      plugins: [
        {
          name: "vigie-component",
          setup(build) {
            build.onResolve({ filter: /^vigie:component$/ }, () => ({ path: ENTRY, namespace: "vigie" }));
            build.onLoad({ filter: /.*/, namespace: "vigie" }, () => ({ contents: around(path), loader: "tsx", resolveDir: dirname(path) }));
            // One React for the frame: the app's own.
            build.onResolve({ filter: REACT }, ({ path: asked }) => ({ path: Bun.resolveSync(asked, dirname(path)) }));
          },
        },
      ],
    }).catch((error: unknown) => ({ success: false as const, logs: [error] as { message?: string }[], outputs: [] }));
    const [script] = built.outputs;
    if (built.success && script) components[name] = { script: await script.text() };
    else problems.push({ at: `components/${name}`, says: `${relative(process.cwd(), path)} cannot be built. ${built.logs[0]?.message ?? ""}`.trim(), fix: "It runs in a browser, so it can use React and nothing of a server." });
  }
  return { components, problems };
}

const around = (path: string) => `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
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
