import { expect, test } from "bun:test";
import { queueSearch, runsOf } from "../../web/src/jobs/search.ts";

test("which queues are listed is in the address, and a word it does not know lists them all", () => {
  expect(queueSearch.parse({ view: "blocked", find: "mail" })).toEqual({ view: "blocked", find: "mail" });
  expect(queueSearch.parse({ view: "active" }).view).toBe("active");
  expect(queueSearch.parse({ view: "all of them" }).view).toBeUndefined();
});

test("the link of before to the runs of a queue leads to them, with all that it said", () => {
  expect(runsOf("mail.send", { q: "order_7", find: "mail", view: "blocked" })).toEqual({ kind: "mail.send", q: "order_7", find: "mail", view: "blocked" });
  for (const search of [{ by: "grouped" as const }, { cause: "e1" }, { at: "r1" }]) expect(runsOf("mail.send", search)).toEqual({ kind: "mail.send", ...search });
  // The page of the queue itself has these.
  expect(runsOf("mail.send", { s: "failed", find: "mail" })).toBeUndefined();
});
