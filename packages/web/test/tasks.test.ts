import { expect, test } from "bun:test";
import { followTasks, type Nitro } from "../src/plugin/tasks.ts";

/** Nitro asks for the file of a task last, once every plugin of Vite has its settings. */
function nitro() {
  const hooks: (() => void)[] = [];
  const options: Nitro["options"] = { virtual: {}, tasks: { "parcels:collect": { handler: "/shop/server/tasks/parcels/collect.ts" }, empty: {} } };
  return { options, hooks: { hook: (_: string, run: () => void) => hooks.push(run) }, build: () => hooks.forEach((run) => run()) };
}
const written = (of: ReturnType<typeof nitro>) => (of.options.virtual["#vigie-task/parcels:collect"] as () => string)();

test("a task is run by a file of ours, which reads the settings when it is written", () => {
  const app = nitro();
  let settings: { url?: string } | undefined;
  followTasks(app, "/vigie", () => Boolean(settings!.url) && "open();");
  app.build();
  settings = { url: "https://vigie.shop.example" };
  expect(app.options.tasks).toEqual({ "parcels:collect": { handler: "#vigie-task/parcels:collect" }, empty: {} });
  expect(written(app)).toBe('open();\nimport * as own from "/shop/server/tasks/parcels/collect.ts";\nimport { followed } from "/vigie/nitro.js";\nexport default followed("parcels:collect", own.default ?? own);');
  // Nowhere to send to: the task of the app, and nothing of ours.
  settings = {};
  expect(written(app)).not.toMatch(/vigie|open/);
  // Built again, as while one writes the app: once is enough.
  app.build();
  settings = { url: "x" };
  expect(written(app)).toContain('from "/shop/server/tasks/parcels/collect.ts"');
});
