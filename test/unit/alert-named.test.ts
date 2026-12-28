/** What an alert counts goes by the name its definition gave it. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type AskJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { subjectOf } from "../../server/api/alerts.ts";
import { apply } from "../../server/definitions/apply.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

beforeAll(async () => {
  await startAccounts();
  apply({ app: app({ jobs: { "orders.pay": { label: "Orders paid" }, "orders.ship": { owner: "Shop" } } }) }, { id: "ada", name: "Ada", through: "api", access: localAccess() });
});
afterAll(() => void db.query("DELETE FROM definitions").run());

const said = (ask: AskJson) => subjectOf({ source: "question", ask }).measure;
test("the runs of a job that has a name are counted by that name", () => {
  expect(said({ from: "job:orders.pay", measure: "count" })).toBe("Orders paid");
});
test("a part of them, or a job without a name, is a count", () => {
  expect(said({ from: "job:orders.pay", measure: "count", where: [{ outcome: "failed" }] })).toBe("Count");
  expect(said({ from: "job:orders.ship", measure: "count" })).toBe("Count");
});
