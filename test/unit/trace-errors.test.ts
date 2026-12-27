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
  app = Bun.spawn(["node", "--import", "@vigiejs/sdk/register", join(root, "test/fixtures/refusing.mjs")], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, OTEL_BSP_SCHEDULE_DELAY: "100", OTEL_BLRP_SCHEDULE_DELAY: "100" }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  for await (const chunk of app.stdout) if ((port = /port (\d+)/.exec(new TextDecoder().decode(chunk))?.[1] ?? "")) break;
});
afterAll(async () => {
  app.kill("SIGKILL");
  await vigie.stop();
});

test("an error with a status, outside of a request, is a failure like any other", async () => {
  const [nightly] = await vigie.until(({ name }) => name === "nightly");
  expect(nightly).toMatchObject({ errors: [{ "exception.type": "AxiosError", "exception.message": "The ledger has no account 7" }], status: { message: "The ledger has no account 7" } });
  expect(nightly!.errors[0]!["exception.stacktrace"]).toContain("refusing.mjs");
  expect(await said("nightly")).toMatchObject({ body: "no ledger tonight", "exception.message": "The ledger has no account 7" });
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

/** The line with this id, as Vigie gets it. */
async function said(id: string) {
  const line = await vigie.line("id", id);
  return { ...vigie.read(line?.attributes), all: JSON.stringify(line), body: line?.body?.stringValue, level: line?.severityText, hasTrace: Boolean(line?.traceId), isTimed: Number(line?.timeUnixNano) > 0 };
}
const ask = (path: string) => fetch(`http://127.0.0.1:${port}/log/${path}`);

test.each([["own", "own", "info", "Error 409"], ["own", "older", "info", "Error 409"], ["by-the-database", "database", "error", "Error"], ["words", "words", "warn", "Error"], ["spread", "spread", "error", "23505"]])("what the app logs of a refusal has none of its words: %s, %s", async (path, id, level, body) => {
  await ask(path);
  const line = await said(id);
  expect(line).toMatchObject({ body, level, hasTrace: true, isTimed: true });
  expect(line.all).not.toContain("Lovelace");
  expect(line.all).not.toContain("refusing.mjs");
});

test("a line without an error is left alone", async () => {
  expect(await said("beside")).toMatchObject({ body: "reserve", level: "info" });
});

test("what a provider said, and that the app failed for, is said in the trace and in the log", async () => {
  vigie.spans.length = 0;
  await ask("provider");
  expect((await vigie.until(({ name }) => name === "ask the ledger"))[0]).toMatchObject({ errors: [{ "exception.message": "The ledger has no account 7" }], status: { message: "The ledger has no account 7" } });
  expect(await said("provider")).toMatchObject({ body: "no ledger", "exception.message": "The ledger has no account 7" });
});

test("a line does not wait for ever for an answer", async () => {
  const from = Date.now();
  const { body } = (await ask("slow"));
  void body?.cancel();
  let line = await vigie.line("id", "slow");
  line ??= await vigie.line("id", "slow");
  expect(line?.body?.stringValue).toBe("no cache");
  expect(Date.now() - from).toBeLessThan(7_000);
});

test("the variables of OpenTelemetry about its batches still count, and one that is no number does not", () => {
  expect(batchOptions({ OTEL_BSP_SCHEDULE_DELAY: "1000", OTEL_BSP_MAX_QUEUE_SIZE: "", OTEL_BSP_EXPORT_TIMEOUT: "soon" })).toEqual({ scheduledDelayMillis: 1000 });
});
