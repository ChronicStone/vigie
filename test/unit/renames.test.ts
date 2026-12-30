import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, spyOn, test } from "bun:test";
import { upgrade } from "../../cli/commands/upgrade.ts";
import { left, renamed } from "../../cli/renames.ts";

test("what is described has a name of its own, and what does something stays", () => {
  expect(renamed(`import { money, vigie } from "@vigiejs/sdk";

vigie.alert("slow", { on: "requests", p95: "duration", above: "2s" }); // vigie.alert
export const order = vigie.entity<Row>("order", { title: ({ id }) => \`\${id}\` });
vigie.alert("few", { on: "jobs", below: 1 });
`)).toBe(`import { money, defineAlert, defineEntity } from "@vigiejs/sdk";

defineAlert("slow", { on: "requests", p95: "duration", above: "2s" }); // vigie.alert
export const order = defineEntity<Row>("order", { title: ({ id }) => \`\${id}\` });
defineAlert("few", { on: "jobs", below: 1 });
`);
  expect(renamed('import { vigie } from "@vigiejs/sdk";\nvigie.start({});\nvigie.job("a", { show: () => [vigie.link("A", "/a")] });')).toBe('import { defineJob, link, vigie } from "@vigiejs/sdk";\nvigie.start({});\ndefineJob("a", { show: () => [link("A", "/a")] });');
  expect(renamed('import { defineJob, vigie as v } from "@vigiejs/adonis"\nv.job("a", {})')).toBe('import { defineJob } from "@vigiejs/adonis"\ndefineJob("a", {})');
});

test("a name that the file has already stays its own", () => {
  expect(renamed('import { vigie } from "@vigiejs/sdk";\nconst link = "/a";\nvigie.job("a", { show: () => [vigie.link("A", link)] });')).toBe('import { defineJob, link as vigieLink } from "@vigiejs/sdk";\nconst link = "/a";\ndefineJob("a", { show: () => [vigieLink("A", link)] });');
  expect(renamed('import { vigie } from "@vigiejs/sdk";\nimport { defineAlert } from "@vigiejs/sdk/v1";\nvigie.alert("a", { on: "jobs", above: 1 });')).toBe('import { defineAlert as vigieDefineAlert } from "@vigiejs/sdk";\nimport { defineAlert } from "@vigiejs/sdk/v1";\nvigieDefineAlert("a", { on: "jobs", above: 1 });');
});

test("the names of an app are said to the package that it has", () => {
  expect(renamed('import { vigie } from "@vigiejs/adonis";\n\ndeclare global {\n  namespace Vigie {\n    interface Jobs {\n      "mail.send": { to: string };\n    }\n  }\n}\nvigie.start();\n')).toBe('import { vigie } from "@vigiejs/adonis";\n\ndeclare module "@vigiejs/adonis" {\n  interface Jobs {\n    "mail.send": { to: string };\n  }\n}\nvigie.start();\n');
  expect(renamed("/** Ours. */\ndeclare namespace Vigie {\n  interface Pages { '/': {} }\n}\n", "@vigiejs/nestjs")).toBe(`/** Ours. */\nimport "@vigiejs/nestjs";\n\ndeclare module "@vigiejs/nestjs" {\n  interface Pages { '/': {} }\n}\n`);
  expect(renamed("export {};\ndeclare global { namespace Vigie { interface Here { client: true } } }")).toBe('export {};\ndeclare module "@vigiejs/sdk" { interface Here { client: true } }');
});

test("what is not old is not touched", () => {
  for (const code of ['import { vigie } from "./mine";\nvigie.alert("a");', 'import { vigie } from "@vigiejs/sdk";\nvigie.run("a", () => {});', "declare global { interface Window { a: 1 } namespace Vigie { interface Jobs {} } }", 'import { vigie } from "@vigiejs/sdk";\nvigie.alert(']) expect(renamed(code)).toBeUndefined();
});

test("a file that speaks to everybody stays one, and so does a vigie that is something else", () => {
  const types = 'declare namespace Vigie {\n  interface Pages { "/": {} }\n}\ninterface ImportMetaEnv { readonly API: string }\n';
  expect(renamed(types)).toBeUndefined();
  expect(left(types)).toStartWith("namespace Vigie is declare module");
  for (const code of ["function a({ vigie }: B) { vigie.alert(1); }", "const vigie = mine();", "try { a(); } catch (vigie) { b(vigie); }", "[1].map((vigie = 2) => vigie);"]) expect(renamed(`import { vigie } from "@vigiejs/sdk";\nvigie.alert("a", {});\n${code}`)).toBeUndefined();
  for (const code of ['const { vigie } = require("@vigiejs/sdk");\nvigie.alert("a", {});', 'import * as sdk from "@vigiejs/sdk";\nsdk.vigie.alert("a", {});', 'import { vigie } from "@vigiejs/sdk";\nvigie?.alert("a", {});']) expect(left(renamed(code) ?? code)).toBe("vigie.alert is defineAlert now.");
  expect(left('import { vigie } from "@vigiejs/sdk";\n// vigie.alert(\nvigie.run("a", work);')).toBeUndefined();
});

test("what is said beside a name stays", () => {
  expect(renamed('import {\n  vigie, // the app\n  defineAlert,\n} from "@vigiejs/sdk";\nvigie /* slow */ .alert("a", {});')).toBe('import {\n  // the app\ndefineAlert,\n} from "@vigiejs/sdk";\n/* slow */ defineAlert("a", {});');
  expect(renamed("export {};\ndeclare global {\n  /** Ours. */\n  namespace Vigie {\n    interface Here { client: true }\n  }\n}")).toBe('export {};\ndeclare module "@vigiejs/sdk" {\n  /** Ours. */\n  interface Here { client: true }\n}');
});

test("vigie upgrade writes them in the code of the app, and what is made or ignored stays", async () => {
  const [home, folder] = [process.cwd(), process.env.VIGIE_DEFINITIONS];
  delete process.env.VIGIE_DEFINITIONS;
  const said: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((text = "") => void said.push(Bun.stripANSI(String(text))));
  const old = 'import { vigie } from "@vigiejs/nestjs";\nvigie.alert("a", { on: "jobs", above: 1 });\n';
  const types = 'declare namespace Vigie {\n  interface Pages { "/": {} }\n}\n';
  try {
    for (const git of [true, false]) {
      const app = realpathSync(mkdtempSync(join(tmpdir(), "vigie-names-")));
      const files = { "package.json": '{"dependencies":{"@vigiejs/nestjs":"2.4.0"}}', "src/vigie.ts": old, "src/names.d.ts": types, "dist/vigie.js": old, "src/other.ts": "export const vigie = 1;\n" };
      for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(app, name)), { recursive: true }); writeFileSync(join(app, name), text); }
      if (git) spawnSync("git", ["init", "-q"], { cwd: app });
      const of = (name: string) => readFileSync(join(app, name), "utf8");
      process.chdir(app);
      said.length = 0;
      expect(await upgrade(undefined)).toBe(0);
      expect(said.join("\n")).toBe("✓ 2 files written with the names of today, such as defineAlert for vigie.alert\n  src/names.d.ts\n  src/vigie.ts");
      expect(of("src/vigie.ts")).toBe('import { defineAlert } from "@vigiejs/nestjs";\ndefineAlert("a", { on: "jobs", above: 1 });\n');
      expect(of("src/names.d.ts")).toStartWith('import "@vigiejs/nestjs";\n\ndeclare module "@vigiejs/nestjs" {');
      expect([of("dist/vigie.js"), of("src/other.ts")]).toEqual([files["dist/vigie.js"], files["src/other.ts"]]);
      said.length = 0;
      expect(await upgrade(undefined)).toBe(0);
      expect(said[0]).toStartWith("✓ Nothing here is of an earlier Vigie.");
      // Both parts in one go, and a package only goes when somebody says so: here nobody can be asked.
      const both = { "package.json": '{"name":"shop","scripts":{"start":"node --import @vigiejs/sdk/register server.js"},"dependencies":{"express":"5","@vigiejs/sdk":"2.4.0","@opentelemetry/auto-instrumentations-node":"0.85.0"}}', "src/vigie.ts": old.replace("nestjs", "sdk") };
      for (const [name, text] of Object.entries(both)) writeFileSync(join(app, name), text);
      said.length = 0;
      expect(await upgrade(undefined)).toBe(0);
      expect(said.join("\n")).toMatch(/^✓ 1 file written with[^]+\n\nVigie holds OpenTelemetry itself now[^]+@opentelemetry\/auto-instrumentations-node[^]+Nothing was changed. To do it: .*vigie.* upgrade --yes$/);
      expect(of("package.json")).toBe(both["package.json"]);
      process.chdir(home);
      rmSync(app, { recursive: true });
    }
  } finally { process.chdir(home); process.env.VIGIE_DEFINITIONS = folder; spy.mockRestore(); }
});
