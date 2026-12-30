/** A component of an app that has no React: ours comes with it, and one that the app has is the one that draws. */
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundled } from "../../server/definitions/bundle.ts";
import { load } from "../../server/definitions/load.ts";

const root = join(import.meta.dir, "../..");
const app = realpathSync(mkdtempSync(join(tmpdir(), "vigie-no-react-")));
afterAll(() => rmSync(app, { recursive: true, force: true }));
const write = (path: string, text: string) => (mkdirSync(join(app, path, ".."), { recursive: true }), writeFileSync(join(app, path), text));
write("package.json", `{ "name": "app", "type": "module" }`);
write("vigie/journey.tsx", `import { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { Dot } from "./dot.tsx";
const Unit = createContext("km");
export default function Journey({ positions }: { positions: { town: string }[] }) {
  const [open] = useState(useContext(Unit) === "km");
  return <ol>{positions.map(({ town }) => <li key={town}><Dot /> {town}</li>)}{open && createPortal(<i>drawn</i>, document.body)}</ol>;
}`);
write("vigie/dot.tsx", `export const Dot = () => <svg />;`);
write("vigie/logs.ts", `import { component, defineLogRenderer } from "@vigiejs/sdk";
defineLogRenderer("parcel", { show: (page, { parcel }) => [component(() => import("./journey.tsx"), { positions: parcel.positions }), ...page] });`);

test("it is read and built, with one React inside", async () => {
  const { problems, components } = await load(join(app, "vigie"));
  expect(problems).toEqual([]);
  const built = await bundled(components);
  expect(built.problems).toEqual([]);
  const { script } = built.components.journey!;
  expect(script).toContain("drawn");
  // The version of React is in each copy of it, once.
  const { version } = (await Bun.file(join(root, "node_modules/react/package.json")).json()) as { version: string };
  expect(script.match(/react\.transitional\.element/g)!.length).toBeLessThan(5);
  expect(script).toContain(version);
}, 60_000);

test("on Node, with the builder of the app", async () => {
  mkdirSync(join(app, "node_modules"), { recursive: true });
  symlinkSync(join(root, "node_modules/rolldown"), join(app, "node_modules/rolldown"));
  const child = Bun.spawn(["node", "--input-type=module", "-e", `const { bundled } = await import(${JSON.stringify(join(root, "server/definitions/bundle.ts"))}); const { components, problems } = await bundled({ journey: ${JSON.stringify(join(app, "vigie/journey.tsx"))} }); console.log(JSON.stringify([problems, components.journey?.script.includes("drawn")]));`], { cwd: app, stdout: "pipe", stderr: "pipe" });
  expect([await new Response(child.stdout).json(), await new Response(child.stderr).text()]).toEqual([[[], true], ""]);
}, 60_000);

test("an app that has a React and no react-dom of its version draws with ours, both halves", async () => {
  write("node_modules/react/package.json", `{ "name": "react", "version": "1.0.0" }`);
  write("node_modules/react/index.js", `throw new Error("another React");`);
  const { components, problems } = await bundled({ journey: join(app, "vigie/journey.tsx") });
  expect([problems, components.journey!.script.includes("another React")]).toEqual([[], false]);
}, 60_000);
