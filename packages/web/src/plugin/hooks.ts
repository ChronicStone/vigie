/**
 * What the build takes from a framework through Vigie. The import of a name is pointed at a small file that wraps it, so
 * the code of the app stays as it is, and a name that nobody imports costs nothing.
 */
export type Side = "page" | "server";
/** `code` makes the names from the real ones, which are in `real`. */
type Hook = { from: string; names: string[]; needs?: string[]; code: string; /** Everything else it gives, for those who import all of it. */ whole?: string[] };

const router = (side: string): Hook => ({ from: side, names: ["createRouter"], code: `import { create } from "../wraps/tanstack-router.js"; export const createRouter = /*#__PURE__*/ create(real.createRouter);` });
const dataRouter = (from: string): Hook => ({
  from,
  names: ["createBrowserRouter", "createHashRouter", "Routes"],
  code: `import { create, routes } from "../wraps/react-router.js";
export const createBrowserRouter = /*#__PURE__*/ create(real.createBrowserRouter);
export const createHashRouter = /*#__PURE__*/ create(real.createHashRouter);
export const Routes = /*#__PURE__*/ routes({ Routes: real.Routes, useLocation: real.useLocation, matchRoutes: real.matchRoutes, createRoutesFromElements: real.createRoutesFromElements, useResolvedPath: real.useResolvedPath });`,
});
const start = (from: string): Hook => ({ from, names: ["createStartHandler"], code: `import { handler } from "../server/start.js"; export const createStartHandler = /*#__PURE__*/ handler(real.createStartHandler);` });
const serverFunctions = (from: string): Hook => ({ from, names: ["createServerRpc"], code: `import { serverFunction } from "../server/tanstack-router.js"; export const createServerRpc = /*#__PURE__*/ serverFunction(real.createServerRpc);` });
const vueRenderer = (from: string): Hook => {
  const names = ["renderToString", "renderToSimpleStream", "renderToNodeStream", "pipeToNodeWritable", "renderToWebStream", "pipeToWebWritable"];
  return { from, names, code: `import { renderer } from "../server/vue.js"; ${names.map((name) => `export const ${name} = /*#__PURE__*/ renderer(real.${name}, "${name}");`).join(" ")}` };
};
const solidRouter: Hook = {
  from: "@solidjs/router",
  names: ["Router"],
  code: `import { createEffect } from "solid-js"; import { router } from "../wraps/solid-router.js";
export const Router = /*#__PURE__*/ router({ Router: real.Router, useCurrentMatches: real.useCurrentMatches, useLocation: real.useLocation, useBeforeLeave: real.useBeforeLeave }, { createEffect });`,
};

const HOOKS: Record<Side, Hook[]> = {
  page: [
    { from: "vue", names: ["createApp", "createSSRApp"], code: `import { create } from "../wraps/vue.js"; export const createApp = /*#__PURE__*/ create(real.createApp, false); export const createSSRApp = /*#__PURE__*/ create(real.createSSRApp, true);` },
    { from: "vue-router", names: ["createRouter"], code: `import { create } from "../wraps/vue-router.js"; export const createRouter = /*#__PURE__*/ create(real.createRouter);` },
    { from: "react-dom/client", names: ["createRoot", "hydrateRoot"], whole: ["version"], code: `import { createRoot as root, hydrateRoot as hydrate } from "../wraps/react.js"; export const createRoot = /*#__PURE__*/ root(real.createRoot); export const hydrateRoot = /*#__PURE__*/ hydrate(real.hydrateRoot);` },
    ...["react-router", "react-router-dom"].map(dataRouter),
    ...["react", "solid", "vue"].map((name) => router(`@tanstack/${name}-router`)),
    { from: "solid-js/web", names: ["hydrate"], code: `import { hydrate as wrap } from "../wraps/solid.js"; export const hydrate = /*#__PURE__*/ wrap(real.hydrate);` },
    { from: "solid-js", names: ["ErrorBoundary"], code: `import { boundary } from "../wraps/solid.js"; export const ErrorBoundary = /*#__PURE__*/ boundary(real.ErrorBoundary);` },
    solidRouter,
    { from: "svelte", names: ["hydrate"], code: `import { hydrate as wrap } from "../wraps/solid.js"; export const hydrate = /*#__PURE__*/ wrap(real.hydrate);` },
  ],
  server: [
    ...["react", "solid", "vue"].flatMap((name) => [start(`@tanstack/${name}-start/server`), serverFunctions(`@tanstack/${name}-start/server-rpc`)]),
    ...["react", "solid", "vue"].map((name): Hook => ({ from: `@tanstack/${name}-router`, names: ["createRouter"], code: `import { router } from "../server/tanstack-router.js"; export const createRouter = /*#__PURE__*/ router(real.createRouter);` })),
    ...["vue/server-renderer", "@vue/server-renderer"].map(vueRenderer),
    { from: "vue-router", names: ["createRouter"], code: `import { router } from "../server/vue.js"; export const createRouter = /*#__PURE__*/ router(real.createRouter);` },
    { from: "@solidjs/start/server", names: ["createHandler"], code: `import { handler } from "../server/solid.js"; export const createHandler = /*#__PURE__*/ handler(real.createHandler);` },
    { from: "@solidjs/start/fns/server", names: ["createServerReference"], code: `import { reference } from "../server/solid.js"; export const createServerReference = /*#__PURE__*/ reference(real.createServerReference);` },
    { ...solidRouter, names: ["Router", "query"], code: `${solidRouter.code} import { query as follow } from "../server/solid.js"; export const query = /*#__PURE__*/ follow(real.query);` },
  ],
};

const escaped = (text: string) => text.replace(/[/.]/g, "\\$&");
/** Only a file that has one of these is looked at. */
export const mentions = (side: Side) => new RegExp(String.raw`from\s*["'](?:${HOOKS[side].map(({ from }) => escaped(from)).join("|")})["']`);

type Named = { start: number; end: number; type: string; local: { name: string }; imported?: { name?: string; value?: string } };
/** What the parser of the build gives, as far as it is read here. */
export type Program = { body: { type: string; start: number; end: number; source?: { value: unknown } | null; specifiers?: unknown[] }[] };

/**
 * The same code, with those names taken from the small file. What goes is replaced by spaces and what comes is on a line of
 * its own at the end, so that every place in the file is still where it was: its source map stays true.
 */
export function takeOver(code: string, program: Program, side: Side, idOf: (from: string) => string) {
  const added: string[] = [];
  let out = code;
  const blank = (start: number, end: number) => void (out = out.slice(0, start) + out.slice(start, end).replace(/[^\n]/g, " ") + out.slice(end));
  for (const { type, start, end, source, specifiers = [] } of program.body) {
    const hook = type === "ImportDeclaration" && HOOKS[side].find(({ from }) => from === source?.value);
    if (!hook) continue;
    const all = specifiers as Named[];
    const from = JSON.stringify(idOf(hook.from));
    if (hook.whole) {
      for (const { type, local, imported } of all) added.push(type === "ImportSpecifier" ? `import { ${imported!.name ?? JSON.stringify(imported!.value)} as ${local.name} } from ${from}` : `import ${type === "ImportNamespaceSpecifier" ? "* as " : ""}${local.name} from ${from}`);
      if (all.length) blank(start, end);
      continue;
    }
    const taken = all.filter(({ imported }) => hook.names.includes(imported?.name ?? ""));
    for (const one of taken) {
      added.push(`import { ${one.imported!.name} as ${one.local.name} } from ${from}`);
      // With the comma after it, which may be a line further.
      const [comma] = /^\s*,/.exec(code.slice(one.end)) ?? [""];
      blank(one.start, one.end + comma.length);
    }
  }
  return added.length ? `${out}\n${added.join(";\n")};\n` : undefined;
}

/** The small file that wraps. `../wraps` is beside where it is said to be. */
export function codeOf(from: string, side: Side) {
  const { code, whole } = HOOKS[side].find((one) => one.from === from)!;
  const all = whole ? `${whole.map((name) => `export const ${name} = real.${name};`).join("")} export default { ...real, createRoot, hydrateRoot };` : "";
  return `import * as real from ${JSON.stringify(from)};\n${code}\n${all}`;
}

/** What was found, for the line that the build prints. */
export const NAMES: Record<string, string> = { vue: "Vue", "react-dom/client": "React", "vue-router": "vue-router", "react-router": "React Router", "react-router-dom": "React Router", "@tanstack/react-router": "TanStack Router", "@tanstack/solid-router": "TanStack Router", "@tanstack/vue-router": "TanStack Router", "@solidjs/router": "Solid Router", "solid-js/web": "Solid", svelte: "Svelte", "@tanstack/react-start/server": "TanStack Start", "@tanstack/solid-start/server": "TanStack Start", "@tanstack/vue-start/server": "TanStack Start", "@solidjs/start/server": "SolidStart", "vue/server-renderer": "server render", "@vue/server-renderer": "server render" };
