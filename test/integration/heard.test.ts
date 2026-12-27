/** `vigie init` says that Vigie heard an app when it heard a request of that app, and an installer learns nothing else. */
import { beforeAll, expect, test } from "bun:test";
import { heardWith } from "../../server/api/heard.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { answerLink, linkRequest, pollLink, startLink } from "../../server/state/links.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const resource = (service: string) => ({ attributes: kv({ "service.name": service }) });
const now = () => `${Date.now()}000000`;

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
}, 60_000);

test.skipIf(!CH)("the installer's own line is no request, nor is one of another app or of another environment", async () => {
  const { secret, code } = startLink({ from: "192.0.2.1", service: "shop-api" });
  expect(await heardWith(secret, "shop-api")).toBeNull();
  expect(linkRequest(code)).not.toBeNull();
  answerLink({ code, allow: true, environment: "STG" }, owner);
  expect(pollLink(secret).status).toBe("approved");

  const STG = { ...HERE, environment: "STG" };
  const request = (service: string, origin: typeof HERE, at = Date.now()) => accept("traces", { resourceSpans: [{ resource: resource(service), scopeSpans: [{ spans: [{ traceId: "a".repeat(32), spanId: "b".repeat(16), name: "GET /orders/:id", kind: 2, startTimeUnixNano: `${at}000000`, endTimeUnixNano: `${at}000000`, attributes: kv({ "http.request.method": "GET" }) }] }] }] }, origin);
  accept("logs", { resourceLogs: [{ resource: resource("shop-api"), scopeLogs: [{ logRecords: [{ timeUnixNano: now(), body: { stringValue: "The key of shop-api works" }, attributes: kv({ "vigie.setup": "true" }) }] }] }] }, STG);
  // This one was there before, so its next request is none of the app that was just connected.
  request("shop-mail", STG, Date.now() - 60_000);
  request("shop-mail", STG);
  request("shop-api", { ...HERE, environment: "PRD" });
  await flushAll();
  expect(await heardWith(secret, "shop-api")).toEqual({ request: null });

  // Its own OpenTelemetry had a name for it already.
  request("shop", STG);
  await flushAll();
  expect(await heardWith(secret, "shop-api")).toEqual({ request: { service: "shop", name: "GET /orders/:id", at: expect.any(Number) } });
  request("shop-api", STG);
  await flushAll();
  expect(await heardWith(secret, "shop-api")).toEqual({ request: { service: "shop-api", name: "GET /orders/:id", at: expect.any(Number) } });
  expect(await heardWith("another", "shop-api")).toBeNull();
});
