/** The shop that `vigie --seed` shows is also the example everybody copies: nothing in it may be wrong. */
import { expect, test } from "bun:test";
import { check } from "../../server/contract/check.ts";
import { load } from "../../server/definitions/load.ts";
import { understood } from "../../server/definitions/understood.ts";
import { review } from "../../server/query/index.ts";
import { STORIES } from "../../server/seed-history.ts";

test("the definitions of the demo shop have no mistake, and its past is about alerts it has", async () => {
  const { app, problems } = await load("demo/shop/vigie");
  expect(problems).toEqual([]);
  const checked = check.app(JSON.parse(JSON.stringify({ ...app, components: {} })));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  expect(review(understood(checked.value))).toEqual([]);
  expect(STORIES.filter(({ rule }) => !rule).map(({ id }) => id).filter((id) => !(id in app.alerts))).toEqual([]);
});

test("a column that shows an amount is written in its currency, on a thing and on a job", async () => {
  const { app } = await load("demo/shop/vigie");
  expect(understood(app).entities.order?.facts?.Total).toEqual({ kind: "money", attribute: "total", currency: "EUR" });
  const sums = { label: "Sums", fields: { sum: { kind: "ms" } }, columns: { Took: { ref: "sum" }, Who: { ref: "user.id" } } } as const;
  expect(understood({ ...app, jobs: { sums } }).jobs.sums?.columns).toEqual({ Took: { kind: "duration", attribute: "sum" }, Who: { ref: "user.id" } });
});
