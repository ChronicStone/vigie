import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { questionOf } from "@web/lib/api.ts";

type Asked = { data: Record<string, unknown> };
/** What a page draws the moment its question changes, before the server has said anything. */
async function drawnAfter(before: Record<string, unknown>, after: Record<string, unknown>, moves?: readonly string[]) {
  let waiting = false;
  const answer = ({ data }: Asked) => (waiting ? new Promise<{ of: unknown }>(() => {}) : Promise.resolve({ of: data }));
  const client = new QueryClient();
  const page = new QueryObserver(client, questionOf(answer, before, moves));
  const leave = page.subscribe(() => {});
  await page.refetch();
  expect(page.getCurrentResult().data).toEqual({ of: before });
  waiting = true;
  page.setOptions(questionOf(answer, after, moves));
  const drawn = page.getCurrentResult().data;
  leave();
  client.clear();
  return drawn;
}
const HERE = { env: "PRD", from: 1, to: 2, services: undefined };

test("another record is never drawn as the one before it", async () => {
  expect(await drawnAfter({ ...HERE, fp: "A" }, { ...HERE, fp: "B" })).toBeUndefined();
  expect(await drawnAfter({ ...HERE, of: "accounts", id: "A" }, { ...HERE, of: "accounts", id: "B" })).toBeUndefined();
  expect(await drawnAfter({ ...HERE, method: "GET", route: "/v1/cart" }, { ...HERE, method: "GET", route: "/v1/search" })).toBeUndefined();
  // Not either when the period moved in the same press.
  expect(await drawnAfter({ ...HERE, fp: "A" }, { ...HERE, fp: "B", from: 5, to: 6 })).toBeUndefined();
});

test("nor another environment, another service or another tab of a list", async () => {
  expect(await drawnAfter(HERE, { ...HERE, env: "DEV" })).toBeUndefined();
  expect(await drawnAfter(HERE, { ...HERE, services: "shop-worker" })).toBeUndefined();
  expect(await drawnAfter({ ...HERE, view: "open" }, { ...HERE, view: "fixed" })).toBeUndefined();
  expect(await drawnAfter({ ...HERE, box: { from: 1, to: 2 } }, { ...HERE, box: { from: 1, to: 3 } })).toBeUndefined();
});

test("the same page stays while its period moves, while a word is typed, and while more of it is asked", async () => {
  expect(await drawnAfter({ ...HERE, fp: "A" }, { fp: "A", env: "PRD", from: 3, to: 4 })).toBeDefined();
  expect(await drawnAfter(HERE, { ...HERE, q: "order" })).toBeDefined();
  expect(await drawnAfter({ ...HERE, most: 20 }, { ...HERE, most: 200 })).toBeDefined();
  expect(await drawnAfter({ ...HERE, level: "warn" }, { ...HERE, level: "error" }, ["level"])).toBeDefined();
});
