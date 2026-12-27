/** The build points a few imports at Vigie. Everything else of a file, and every place in it, stays as it was. */
import { expect, test } from "bun:test";
import { parseAst } from "vite";
import { mentions, type Program, type Side, takeOver } from "../src/plugin/hooks.ts";

const taken = (code: string, side: Side = "page") => (mentions(side).test(code) ? takeOver(code, parseAst(code) as unknown as Program, side, (from) => `vigie:${from}`) : undefined);

test("only the names that are followed are taken, whatever they are called there", () => {
  const code = 'import { ref, createApp as make, h } from "vue";\nmake(h("p", ref(1).value));';
  const out = taken(code)!;
  expect(out).toContain('import { createApp as make } from "vigie:vue"');
  expect(out.split("\n")[0]).toMatch(/^import \{ ref, +h \} from "vue";$/);
  expect(out.indexOf("make(h(")).toBe(code.indexOf("make(h("));
});

test("the last name, one on its own and one line each", () => {
  expect(taken('import { ref, createApp } from "vue"')).toMatch(/^import \{ ref, +\} from "vue"\n/);
  expect(taken('import{createRouter}from"vue-router";go()')).toContain("go()");
  const long = 'import {\n  createRouter,\n  createWebHistory,\n} from "vue-router";\nstart();';
  expect(taken(long)!.split("\n").findIndex((line) => line === "start();")).toBe(4);
  for (const code of ['import { ref, createApp } from "vue"', 'import{createRouter}from"vue-router";go()', long]) expect(() => parseAst(taken(code)!)).not.toThrow();
});

test("all of react-dom, by any way of asking for it", () => {
  expect(taken('import ReactDOM from "react-dom/client";\nReactDOM.createRoot(a)')).toContain('import ReactDOM from "vigie:react-dom/client"');
  expect(taken('import * as ReactDOM from "react-dom/client";')).toContain('import * as ReactDOM from "vigie:react-dom/client"');
  expect(taken('import { hydrateRoot } from "react-dom/client";')).toContain('import { hydrateRoot as hydrateRoot } from "vigie:react-dom/client"');
});

test("an example in a comment, another name and another package are left alone", () => {
  expect(taken('/** import { createApp } from "vue" */\nexport const one = 1;')).toBeUndefined();
  expect(taken('import { ref } from "vue"')).toBeUndefined();
  expect(taken('import { createRouter } from "./vue-router"')).toBeUndefined();
  expect(taken('import { createStartHandler } from "@tanstack/react-start/server"', "page")).toBeUndefined();
  expect(taken('import { createStartHandler } from "@tanstack/react-start/server"', "server")).toContain("vigie:@tanstack/react-start/server");
});
