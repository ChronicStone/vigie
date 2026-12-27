/** What the traces of an app on `@vigiejs/sdk/register` say of its errors. Adonis and Nest each have a test of their own beside their code. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { batchOptions } from "../../sdk/refusals.ts";
import { standIn } from "../fixtures/traces.ts";

const vigie = standIn();
let app: Bun.Subprocess<"ignore", "pipe", "inherit">;
let port = "";
beforeAll(async () => {
  const root = join(import.meta.dir, "../..");
  app = Bun.spawn(["node", "--import", "@vigiejs/sdk/register", join(root, "test/fixtures/refusing.mjs")], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, OTEL_BSP_SCHEDULE_DELAY: "100" }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  for await (const chunk of app.stdout) if ((port = /port (\d+)/.exec(new TextDecoder().decode(chunk))?.[1] ?? "")) break;
});
afterAll(async () => {
  app.kill("SIGKILL");
  await vigie.stop();
});

async function reserve(path: string) {
  vigie.spans.length = 0;
  await fetch(`http://127.0.0.1:${port}${path}`);
  await vigie.until(({ kind }) => kind === 2);
  return (await vigie.until(({ name }) => name === "reserve"))[0]!;
}

test("a refusal keeps its kind and none of its words", async () => {
  expect(await reserve("/taken")).toMatchObject({ errors: [{ "exception.type": "Error" }], status: { code: 2 } });
  expect(JSON.stringify(vigie.spans)).not.toContain("Lovelace");
});

test("a failure says why, and where", async () => {
  const { errors, status } = await reserve("/broken");
  expect(status.message).toBe("No stock");
  expect(errors[0]!["exception.stacktrace"]).toContain("refusing.mjs");
});

test("the variables of OpenTelemetry about its batches still count, and one that is no number does not", () => {
  expect(batchOptions({ OTEL_BSP_SCHEDULE_DELAY: "1000", OTEL_BSP_MAX_QUEUE_SIZE: "", OTEL_BSP_EXPORT_TIMEOUT: "soon" })).toEqual({ scheduledDelayMillis: 1000 });
});
