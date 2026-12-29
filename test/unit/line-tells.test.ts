import { expect, test } from "bun:test";
import { without } from "@web/lib/query.ts";
import { stamp } from "@web/lib/say.ts";
import { tellsOf } from "../../server/lib/line-tells.ts";

test("after the words of a line: why it failed, who and what it was about, then the rest, four at most", () => {
  expect(tellsOf({ attempts: "3", "workspace.accountId": "cus_7", "task.key": "order:order_7816", reason: "card_declined", plan: "pro", region: "eu" }, "charge failed")).toEqual([["reason", "card_declined"], ["account", "cus_7"], ["order", "order_7816"], ["attempts", "3"]]);
});

test("nothing its columns or its words say already, nothing only a machine reads, nothing long", () => {
  expect(tellsOf({ method: "GET", status: "200", durationMs: "12", requestId: "req_1", "db.queries": "4", "task.kind": "receipts", items: "0", note: "x".repeat(41), body: '{"a":1}', "order.id": "order_7816" }, "paid order_7816")).toEqual([]);
});

test("what is left out of a search takes the place of what was looked for", () => {
  expect(without("route:/cart slow", "route", "/cart")).toBe("slow route!=/cart");
  expect(without(without("", "plan", "pro"), "plan", "pro")).toBe("plan!=pro");
});

test("a time to copy says its day, its thousandths and its zone", () => {
  const at = new Date(2026, 11, 28, 15, 26, 25, 412).getTime();
  expect(stamp(at)).toMatch(/^2026-12-28 15:26:25\.412 [+-]\d\d:\d\d$/);
  expect(Date.parse(stamp(at).replace(" ", "T").replace(" ", ""))).toBe(at);
});
