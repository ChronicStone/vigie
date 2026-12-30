import { expect, test } from "bun:test";
import { defineLogRenderer, type LogRenderer } from "../../sdk/v1.ts";
import { fileOf } from "../../server/definitions/as-code.ts";
import { rendererAsCode } from "../../server/definitions/renderer-as-code.ts";
import { readCode } from "../support/read-code.ts";

type Said = Pick<LogRenderer, "match" | "row" | "render">;
const made = (renderer: Said) => rendererAsCode(defineLogRenderer({ id: "it", title: "It", ...renderer }));
/** What it became, once its code was read again. */
function log(renderer: Said) {
  const one = made(renderer);
  if (!("code" in one)) throw new Error("why" in one ? one.why : one.needless);
  return { ...readCode(fileOf([{ all: [one] }])).logs![one.id]!, lost: one.lost, id: one.id };
}
const nums = (...items: { label: string; value: never }[]) => [{ t: "nums" as const, items }];

test("a renderer of the first version is the same title, columns, units and bad values", () => {
  const one = log({
    match: "payment.*",
    row: (e) => `${e.str("payment.provider")} took ${e.num("payment.ms")} ms`,
    render: (e) => nums(
      { label: "status", value: { t: "badge", text: e.str("payment.status"), tone: e.str("payment.status") === "declined" ? "error" : undefined } as never },
      { label: "Took", value: { t: "duration", ms: e.num("payment.ms") } as never },
      { label: "Tries", value: { t: "text", text: String(e.num("payment.tries")), tone: e.num("payment.tries") > 2 ? "warn" : undefined } as never },
    ),
  });
  expect(one.lost).toEqual([]);
  expect(one.id).toBe("payment");
  expect(one.title).toEqual([{ ref: "payment.provider" }, " took ", { ref: "payment.ms" }]);
  expect(one.columns).toMatchObject({ Status: { ref: "payment.status" }, Tries: { ref: "payment.tries" } });
  expect(one.fields).toMatchObject({ "payment.ms": { kind: "ms" }, "payment.status": { bad: ["declined"] }, "payment.tries": { bad: { above: 2 } } });
});

test("what was worked out has no column, and that is said", () => {
  const one = log({ match: "cache.*", render: (e) => nums({ label: "Hits", value: e.num("cache.hits") as never }, { label: "Rate", value: `${Math.round((100 * e.num("cache.hits")) / e.num("cache.asked"))}%` as never }) });
  expect(Object.keys(one.columns!)).toEqual(["Hits"]);
  expect(one.lost.join()).toContain('"Rate" was worked out');
});

test("words that were beside some lines only do not become a title", () => {
  const one = log({ match: "mail.*", row: (e) => (e.num("mail.bounced") > 0 ? `${e.num("mail.bounced")} bounced` : null), render: (e) => nums({ label: "Sent", value: e.num("mail.sent") as never }) });
  expect(one.title).toBeUndefined();
  expect(one.lost.join()).toContain("beside some lines only");
});

test("one that lists its fields is not needed, and one for many names or that breaks stays", () => {
  expect(made({ match: "geo.*", render: (e) => [{ t: "kv", rows: e.keys("geo.").map((key) => ({ key, label: key, value: e.str(key) })) }] })).toMatchObject({ needless: expect.any(String) });
  expect(made({ match: "pay*", render: () => [] })).toMatchObject({ why: expect.stringContaining("for one field") });
  expect(made({ match: "geo.*", render: () => { throw new Error("No client"); } })).toMatchObject({ why: expect.stringContaining("No client") });
});

test("one that parses a field is read for the rest", () => {
  const one = log({ match: "payment.*", render: (e) => [...nums({ label: "Provider", value: e.str("payment.provider") as never }), { t: "json", value: JSON.parse(e.str("payment.answer")) }] });
  expect(one.columns).toEqual({ Provider: { ref: "payment.provider" } });
  expect(one.lost.join()).toContain("It drew JSON of its own");
  expect(() => JSON.parse("{")).toThrow();
  expect(made({ match: "payment.*", render: (e) => (JSON.parse(e.str("payment.lines")) as { name: string }[]).map(({ name }) => name) })).toMatchObject({ why: expect.stringContaining("without a real log") });
});
