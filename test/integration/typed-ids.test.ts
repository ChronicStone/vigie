/** An id that is of one kind only when something beside it says so, and what a provider was asked. On a real store, and all invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AppFlowJson, type AskJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { storyOf, seenLately } from "../../server/definitions/one.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { definitionsOf, keep } from "../../server/definitions/store.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const now = Date.now();
const at = (ago: number) => new Date(now - ago * 60_000).toISOString();
const says = (ago: number, operation: string, attributes: Record<string, string>, more: Record<string, string> = {}) => JSON.stringify({ Timestamp: at(ago), TraceId: `t${ago}`, ServiceName: "api", Environment: "DEV", Operation: operation, LogAttributes: { operation, ...attributes }, ...more });
const about = (type: string, id: string) => ({ "subject.type": type, "subject.id": id });
const call = (ago: number, host: string, method: string, attributes: Record<string, string>, status = 200) => JSON.stringify({ Timestamp: at(ago), TraceId: `c${ago}`, SpanId: `s${ago}`, SpanName: method, SpanKind: "Client", ServiceName: "api", Environment: "DEV", Duration: 1_000_000, SpanAttributes: { "server.address": host, "http.request.method": method, "http.response.status_code": String(status), ...attributes } });

const ids = [{ in: "subject.id", when: { "subject.type": "parcel" } }];
const moves: AppFlowJson = { follow: { entity: "parcel" }, steps: [{ name: "left", on: { key: "event:left" } }, { name: "arrived", on: { key: "event:arrived" } }] };
const said = app({ entities: { parcel: { ids }, van: { ids: [{ in: "subject.id", when: { "subject.type": "van" } }] } }, flows: { moves } });

describe.skipIf(!process.env.CLICKHOUSE_URL)("an id beside its type", () => {
  const moment = { env: "DEV", from: now - 3_600_000, to: now + 1_000 };
  const parcel = { ids };
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    expect(reviewed(said)).toEqual([]);
    keep(DEFAULT_PROJECT, { app: said, places: {}, by: "Ada", note: "" });
    await insert("logs", [
      says(30, "left", about("parcel", "7")), says(29, "arrived", about("parcel", "7")), says(28, "left", about("parcel", "8")),
      // The van has the same number as a parcel, and never arrives.
      says(27, "left", about("van", "7")), says(26, "left", about("van", "9")), says(25, "left", { "subject.id": "10" }),
      says(24, "tried", { "task.kind": "labels.print", "task.id": "a", "taskOutcome.type": "WAIT", "taskOutcome.code": "PRINTER_OFF" }),
    ].join("\n"));
    await insert("spans", [
      call(20, "api.post.example", "POST", { "provider.operation": "parcels.create", "peer.service": "Post" }), call(19, "api.post.example", "POST", { "provider.operation": "parcels.create", "peer.service": "Post" }, 503),
      call(18, "api.post.example", "GET", { "url.full": "https://api.post.example/v1/parcels/88213?key=x" }),
    ].join("\n"));
  });
  afterAll(async () => { db.query("DELETE FROM definitions").run(); await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

  const ask = async (question: AskJson) => {
    const told = await reading({ project: HERE.project, environments: null, people: "shown" }, () => answer(question, boundsOf(DEFAULT_PROJECT, moment, { id: "ada", name: "Ada", through: "app", access: localAccess() })));
    if (told.state !== "measured") return told.state === "failed" ? `${told.problem.at}: ${told.problem.says}` : told.because;
    return told.data.shape === "groups" ? Object.fromEntries(told.data.groups.map(({ by, value }) => [Object.values(by).join(" "), value])) : told.data.shape === "one" ? told.data.value : told.data;
  };

  test("only what says it is a parcel is in the list and in the story of one", async () => {
    expect((await seenLately(parcel, moment)).map(({ id }) => id)).toEqual(["8", "7"]);
    expect((await storyOf(parcel, "7", moment)).map(({ name }) => name)).toEqual(["arrived", "left"]);
    expect(await storyOf(parcel, "9", moment)).toEqual([]);
    expect(Object.keys(definitionsOf(DEFAULT_PROJECT).manifest.entities)).toEqual(["parcel", "van"]);
  });

  test("a flow of parcels has no van in it", async () => {
    expect(await ask({ from: "flow:moves", measure: "count" })).toBe(2);
  });

  test("calls are counted by what was asked, as the page of a provider names it", async () => {
    expect(await ask({ from: "calls", measure: "count", by: ["operation"] })).toEqual({ "parcels.create": 2, "/v1/parcels/:id": 1 });
    expect(await ask({ from: "all:calls", measure: "count", by: ["method"] })).toEqual({ POST: 2, GET: 1 });
    expect(await ask({ from: "calls", measure: "count", where: [{ operation: "parcels.create", outcome: "failed" }] })).toBe(1);
  });

  test("and by who was called: the name that the app gives it, or its address", async () => {
    expect(await ask({ from: "calls", measure: "count", by: ["provider"] })).toEqual({ Post: 2, "api.post.example": 1 });
    expect(await ask({ from: "calls", measure: "count", where: [{ provider: "Post", outcome: "failed" }] })).toBe(1);
  });

  test("a run that waits says why, by its code", async () => {
    expect(await ask({ from: "job:labels.print", measure: "count", by: ["code"] })).toEqual({ PRINTER_OFF: 1 });
  });
});
