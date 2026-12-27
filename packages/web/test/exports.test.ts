/** What an app can import is in what npm gets, with its types, and loads. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";

const root = join(import.meta.dir, "..");
test("every export of the package is a file that is published", () => {
  const { stdout } = Bun.spawnSync(["bun", "pm", "pack", "--dry-run", "--ignore-scripts"], { cwd: root });
  const published = new Set([...stdout.toString().matchAll(/^packed \S+ (.+)$/gm)].map(([, path]) => `./${path}`));
  expect(published.size).toBeGreaterThan(10);
  const wanted = Object.values(pkg.exports).flatMap((each) => (typeof each === "string" ? [each] : Object.values(each)));
  expect(wanted.filter((file) => !published.has(file))).toEqual([]);
});

test("@vigiejs/web/tag needs nothing beside it, in Node", () => {
  const code = `import { changeTag } from "@vigiejs/web/tag"; process.stdout.write(changeTag('<script id="vigie" data-options="{}"></script>', () => ({ key: "vb_1" })));`;
  const { stdout } = Bun.spawnSync(["node", "--input-type=module", "-e", code], { cwd: root });
  expect(stdout.toString()).toBe('<script id="vigie" data-options="{&quot;key&quot;:&quot;vb_1&quot;}"></script>');
  expect(new Bun.Transpiler().scanImports(readFileSync(join(root, "build/server/tag.js"), "utf8"))).toEqual([]);
});
