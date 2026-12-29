import { expect, test } from "bun:test";
import { factsOf } from "../../web/src/jobs/queue.tsx";

type File = Parameters<typeof factsOf>[0];
const NOW = Date.UTC(2026, 11, 29, 12);
const file = (more: object) => ({ queue: { blocker: { kind: "provider", name: "postwing.example", why: "Refuses", since: NOW - 7_200_000 } }, provider: null, alerts: [{ incident: 4, name: "Mail does not arrive", since: NOW - 60_000 }], last: { at: NOW, run: "r1", name: "Error", message: "Maximum sending rate exceeded", issue: "f1" }, again: [3], next: NOW + 8000, every: null, now: NOW, ...more }) as unknown as File;

test("a queue in trouble says its last error beside what is in the way: one press leads to its advice", () => {
  const facts = factsOf(file({}));
  expect(facts.map(({ id }) => id)).toEqual(["blocker", "last", "next", "alert 4"]);
  expect(facts[1]!.to).toEqual({ is: "issue", id: "f1" });
  // Nothing went wrong: when it goes on comes first after what is in the way.
  expect(factsOf(file({ last: null })).map(({ id }) => id)).toEqual(["blocker", "next", "alert 4"]);
});
