/** An app that something else watches already, and Vigie added to it. Whoever was there gets what they got before, to the attribute. */
import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../fixtures/beside/run.ts";

const fixture = (file: string) => join(import.meta.dir, "../fixtures/beside", file);
const OURS = ["--import", "@vigiejs/sdk/register"];
const SAYS = "Something else follows the requests of this app already";
type Case = { app: string; args?: string[]; env?: Record<string, string> };

/** Without Vigie, then with it before and after theirs. */
async function compared({ app, args = [], env = {} }: Case) {
  const [before, first, last] = await Promise.all([run(app, args, env), run(app, [...OURS, ...args], env), run(app, [...args, ...OURS], env)]);
  // Three orders, what each asks of the shop itself, and more where Express is followed too.
  expect(before.theirs.length).toBeGreaterThan(11);
  expect(first.theirs).toEqual(before.theirs);
  expect(last.theirs).toEqual(before.theirs);
  return { before, first, last };
}

describe("with an OpenTelemetry of its own, nothing of theirs changes, and one line says who follows the requests", () => {
  const cases: Record<string, Case> = {
    "an app of modules, theirs with --import": { app: "app.mjs", args: ["--import", fixture("otel.mjs")] },
    "an app of modules, theirs with --require": { app: "app.mjs", args: ["--require", fixture("otel.cjs")] },
    "an app of modules, theirs in its code": { app: "app.mjs", env: { THEIRS: fixture("otel.mjs") } },
    "an app of require, theirs with --require": { app: "app.cjs", args: ["--require", fixture("otel.cjs")] },
    "an app of require, theirs in its code": { app: "app.cjs", env: { THEIRS: fixture("otel.cjs") } },
    "Sentry, when it brings an OpenTelemetry": { app: "app.mjs", args: ["--import", fixture("sentry.mjs")], env: { SENTRY_OTEL: "1" } },
  };
  for (const [name, one] of Object.entries(cases))
    test(name, async () => {
      const { before, first, last } = await compared(one);
      expect(before.said).not.toContain(SAYS);
      for (const { said, vigie } of [first, last]) {
        expect(said.split(SAYS)).toHaveLength(2);
        expect(said).toContain("/docs/start/beside");
        // Not a part of them, which would look like all.
        expect(vigie.filter(({ name }) => name.startsWith("GET /"))).toEqual([]);
      }
    }, 120_000);
});

describe("in Nest, where the first line of the app is ours", () => {
  const cases: Record<string, Case> = {
    "theirs with --import": { app: "nest.mjs", args: ["--import", fixture("otel.mjs")] },
    "theirs in its code": { app: "nest.mjs", env: { THEIRS: fixture("otel.mjs") } },
    "Sentry, when it brings an OpenTelemetry": { app: "nest.mjs", env: { THEIRS: fixture("sentry.mjs"), SENTRY_OTEL: "1" } },
  };
  for (const [name, { app, args = [], env }] of Object.entries(cases))
    test(name, async () => {
      const [before, first, last] = await Promise.all([undefined, "first", "last"].map((VIGIE) => run(app, args, { ...env, ...(VIGIE && { VIGIE }) })));
      expect(before!.theirs.length).toBeGreaterThan(11);
      for (const { theirs, vigie, said } of [first!, last!]) {
        // No name of ours, no job of ours: their traces are as they were.
        expect(theirs).toEqual(before!.theirs);
        expect(vigie).toEqual([]);
        expect(said.split(SAYS)).toHaveLength(2);
      }
    }, 120_000);
});

test("Sentry by itself brings none, so both get every request", async () => {
  const { first, last } = await compared({ app: "app.cjs", args: ["--require", fixture("sentry.cjs")] });
  for (const { said, vigie } of [first, last]) {
    expect(said).not.toContain("[vigie]");
    expect(vigie.filter(({ name }) => name === "GET /orders/:id")).toHaveLength(3);
  }
}, 120_000);

test("a key that Vigie refuses is said once, and the app goes on", async () => {
  const { said } = await run("app.mjs", OURS, { VIGIE_KEY: "vk_wrong" }, true);
  expect(said.split("refused the key (401)")).toHaveLength(2);
  expect(said.match(/\[vigie\]/g)).toHaveLength(1);
  expect(said).toContain("Set VIGIE_KEY to a key for an app");
}, 120_000);

test("an app with a newer @opentelemetry/api than the one of the SDK writes in the same traces", async () => {
  const [from, api] = [join(import.meta.dir, "../../node_modules/@opentelemetry/api"), mkdtempSync(join(tmpdir(), "vigie-api-"))];
  try {
    cpSync(from, api, { recursive: true });
    const { version } = JSON.parse(readFileSync(join(api, "package.json"), "utf8")) as { version: string };
    for (const file of ["package.json", ...readdirSync(join(api, "dist"), { recursive: true }).map((name) => `dist/${name}`)])
      if (/\.(?:cjs|mjs|js|json)$/.test(file)) writeFileSync(join(api, file), readFileSync(join(api, file), "utf8").replaceAll(version, "1.42.0"));
    const { vigie } = await run("app.cjs", OURS, { API: api });
    expect(vigie.filter(({ name, above }) => name === "price" && above === "request handler - /orders/:id")).toHaveLength(3);
    expect(vigie.filter(({ attributes }) => attributes["order.id"])).toHaveLength(3);
  } finally {
    rmSync(api, { recursive: true, force: true });
  }
}, 120_000);
