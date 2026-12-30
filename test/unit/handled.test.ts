import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const app = join(import.meta.dir, "../fixtures/handled.mjs");
const quiet = { handled: 0, kept: 0, caught: 0, forgotten: 1 };

test.each([["Node", "node"], ["Bun", process.execPath]])("under %s, an error that the app handles stays handled, and one that it forgets is still its own", async (_, by) => {
  const vigie = standIn();
  const ran = Bun.spawn([by, by === "node" ? "--import" : "--preload", "@vigiejs/sdk/register", app], { cwd: join(import.meta.dir, "../.."), env: { PATH: process.env.PATH, VIGIE_URL: vigie.url }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const said = await new Response(ran.stdout).text();
  await vigie.stop();
  expect(JSON.parse(said)).toEqual({ run: quiet, call: quiet, span: quiet, step: quiet });
}, 20_000);
