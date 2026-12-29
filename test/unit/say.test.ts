import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { parseSearch } from "@server/api/log-search.ts";
import * as say from "@web/lib/say.ts";
import { deedsOf, filterOf, type Subject, toOf } from "@web/lib/subject.ts";
import { unbroken } from "../../web/src/kit/unit.tsx";

const [MIN, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const NOW = new Date(2026, 11, 26, 13, 5, 9).getTime();
const on = (month: number, date: number, year = 2026) => new Date(year, month - 1, date, 9, 7, 4, 12).getTime();

describe("one way to write each thing", () => {
  const table: [string, string, string][] = [
    // The six of the audit.
    ["75 seconds", say.length(75_000), "1 min 15 s"],
    ["90 minutes", say.length(90 * MIN), "1 h 30 min"],
    ["1240 ms", say.length(1240), "1.24 s"],
    ["28 hours", say.length(100_020_000), "27 h 47 min"],
    ["0.4%", say.share(0.004), "0.4%"],
    ["12 345", say.count(12_345), "12,345"],
    ["12 345, no room", say.count(12_345, "short"), "12.3K"],
    // At the edge of each unit: never "60 s", "1000 ms" nor "60 min".
    ["nothing", say.length(0), "0 ms"],
    ["40 µs", say.length(0.04), "<0.1 ms"],
    ["400 µs", say.length(0.4), "0.4 ms"],
    ["under a second", say.length(999.4), "999 ms"],
    ["a second", say.length(999.6), "1 s"],
    ["1200 ms", say.length(1200), "1.20 s"],
    ["10 s", say.length(9_996), "10 s"],
    ["12.4 s", say.length(12_400), "12.4 s"],
    ["a minute", say.length(59_960), "1 min"],
    ["10 min", say.length(599_700), "10 min"],
    ["an hour", say.length(3_599_000), "1 h"],
    ["2 days", say.length(2 * DAY), "2 days"],
    ["a share too small", say.share(0.000_01), "<0.01%"],
    ["none", say.share(0), "0%"],
    ["all", say.share(1), "100%"],
    ["nearly all", say.share(0.999_96), ">99.99%"],
    ["an objective", say.share(0.9995), "99.95%"],
    ["it never rounds up to all", say.share(0.999_87), "99.98%"],
    ["4.8%", say.share(0.0482), "4.8%"],
    ["not a number", say.share(Number.NaN), "0%"],
    ["a few", say.count(4.52), "4.5"],
    ["one", say.times(1, "run"), "1 run"],
    ["none of them", say.times(0, "run"), "0 runs"],
    ["queries", say.times(12_345, "query"), "12,345 queries"],
    ["boxes", say.times(2, "box"), "2 boxes"],
    ["people", say.times(2, "person", "people"), "2 people"],
    ["once", say.often(1), "once"],
    ["bytes", say.size(512), "512 B"],
    ["KB", say.size(107_520), "105 KB"],
    ["the edge of a KB", say.size(1023.8), "1 KB"],
    ["GB", say.size(2.2 * 1024 ** 3), "2.2 GB"],
    ["a calm rate", say.rate(0.07), "0.07"],
    ["a rate too small", say.rate(0.001), "<0.01"],
    ["money", say.money(18_420.5, "EUR"), "€18,420.50"],
    ["a call to a model", say.money(0.0042), "$0.0042"],
    ["money, no room", say.money(18_420.5, "EUR", "short"), "€18.4K"],
    ["same", say.change(0.012)!, "same"],
    ["less", say.change(-0.34)!, "−34%"],
    ["ten times", say.change(11)!, "×12"],
    // A number and the unit it came in.
    ["seconds of waiting", say.figure(75, "s"), "1 min 15 s"],
    ["a percent", say.figure(0.4, "%"), "0.4%"],
    ["a percent of another thing", say.figure(1500, "%"), "1,500%"],
    ["just past the whole", say.figure(102.44, "%"), "102.4%"],
    ["memory", say.figure(2253, "MB"), "2.2 GB"],
    ["a metric", say.figure(1234.56, "orders"), "1,235 orders"],
    ["a level", say.figure(45.67), "45.7"],
    ["below zero", say.figure(-1240, "ms"), "−1.24 s"],
    // Moments.
    ["today", say.at(NOW - HOUR, "short", NOW), "12:05"],
    ["before", say.at(on(12, 24), "short", NOW), "24 Dec"],
    ["before, in full", say.at(on(12, 24), "full", NOW), "24 Dec, 09:07"],
    ["before the new year, seen after it", say.day(on(12, 28), on(1, 3, 2027)), "28 Dec"],
    ["another year", say.at(on(11, 4, 2025), "short", NOW), "4 Nov 2025"],
    ["to the second", say.clock(on(9, 1), "second"), "09:07:04"],
    ["to the thousandth", say.clock(on(9, 1), "thousandth"), "09:07:04.012"],
    ["September", say.day(on(9, 1), NOW), "1 Sep"],
    ["two days of a month", say.days(on(12, 25), on(12, 26), NOW), "25 to 26 Dec"],
    ["over two months", say.days(on(11, 28), on(12, 3), NOW), "28 Nov to 3 Dec"],
    ["over the new year, seen in January", say.days(on(12, 28), on(1, 3, 2027), on(1, 5, 2027)), "28 Dec to 3 Jan"],
    ["days that came back since", say.days(on(3, 3, 2025), on(3, 5, 2025), NOW), "3 to 5 Mar 2025"],
    ["just now", say.ago(NOW - 2000, NOW), "now"],
    ["12 s ago", say.ago(NOW - 12_000, NOW), "12 s ago"],
    ["an hour ago, never 60 min", say.ago(NOW - 3_580_000, NOW), "1 h ago"],
    ["yesterday", say.ago(NOW - 30 * HOUR, NOW), "Yesterday"],
    ["never", say.ago(null, NOW), "Never"],
    ["soon", say.ahead(NOW + 80 * MIN, NOW), "in 1 h 20 min"],
    ["so for", say.since(NOW - 75_400, NOW), "1 min 15 s"],
    ["so for a moment", say.since(NOW - 2_300, NOW), "2 s"],
  ];
  test.each(table)("%s", (_, said, wanted) => expect(said).toBe(wanted));

  test("a figure and its unit come apart", () => {
    expect([say.length(1240), say.length(75_000), say.share(0.004), "12,345", "€18.4K", "<0.1 ms"].map(say.read)).toEqual([
      { value: "1.24", unit: "s" }, { value: "1 min 15", unit: "s" }, { value: "0.4", unit: "%" }, { value: "12,345" }, { value: "€18.4", unit: "K" }, { value: "<0.1", unit: "ms" },
    ]);
  });
});

const EVERY: Subject[] = [
  { is: "route", method: "POST", route: "/v1/orders/:id" }, { is: "job", name: "orders/send receipt" }, { is: "run", id: "r 1" }, { is: "worker", name: "w-1" }, { is: "service", name: "api" }, { is: "provider", name: "api.pay.test:443" },
  { is: "release", name: "2.4.0+build/7" }, { is: "table", name: "orders" }, { is: "query", hash: "ab12" }, { is: "trace", id: "t1" }, { is: "issue", id: "f1" }, { is: "alert", id: "orders: late" }, { is: "incident", id: "i1" }, { is: "trigger", id: "x" },
  { is: "approval", id: "a1" }, { is: "dashboard", id: "d1" }, { is: "flow", id: "order" }, { is: "account", id: "acc 1" }, { is: "person", id: "u/1" }, { is: "entity", of: "order", id: "7862" }, { is: "event", id: "e1" }, { is: "field", field: "cart.kind", value: "gift card" },
];

describe("a thing and its address", () => {
  const files = readdirSync(join(import.meta.dir, "../../web/src/routes"));
  /** `_app.jobs.kinds.$kind.tsx` as a pattern. */
  const pages = files.filter((file) => file.startsWith("_app.")).map((file) => new RegExp(`^/${file.slice(5, -4).replace(/\.index$/, "").split(".").map((step) => (step.startsWith("$") && step !== "$" ? "[^/]+" : step.replaceAll("$", "\\$"))).join("/")}$`));
  test("each one opens a page that is there", () => {
    expect(EVERY.map((of) => toOf(of).to).filter((to) => !pages.some((page) => page.test(to)))).toEqual([]);
  });
  test("a name with a slash, a space or a sign stays one step of the address", () => {
    for (const of of EVERY) expect(toOf(of).to).toMatch(/^[\w/.%~-]+$/);
  });
  test("what keeps only it is read back by the search", () => {
    expect(parseSearch(filterOf(EVERY[0]!)!).filters).toEqual([{ field: "route", op: "is", values: ["/v1/orders/:id"] }, { field: "method", op: "is", values: ["POST"] }]);
    expect(parseSearch(filterOf(EVERY[1]!)!)).toEqual({ filters: [{ field: "task.kind", op: "is", values: ["orders/send receipt"] }], text: "" });
    expect(parseSearch(filterOf({ is: "field", field: "tag", value: "*" })!).filters[0]!.values).toEqual(["*"]);
  });
  test("the five actions, in their order", () => {
    expect(deedsOf(EVERY[0]!).map(({ label }) => label)).toEqual(["Open", "Only this", "Compare", "Alert me", "Add to a dashboard"]);
    expect(deedsOf({ is: "field", field: "plan", value: "pro" }).map(({ label }) => label)).toEqual(["Only this"]);
    expect(deedsOf({ is: "issue", id: "f1" }).map(({ label }) => label)).toEqual(["Open"]);
  });
  test("the measures it asks are measures of Explore", async () => {
    const { measuresOf, RECORDED } = await import("@server/answers/measures.ts");
    const known = new Set(measuresOf({ signals: {}, flows: {} }, new Set(RECORDED), []).map(({ id }) => id));
    for (const of of EVERY) for (const { address } of deedsOf(of)) if (address.search?.show) expect(known).toContain(address.search.show as string);
  });
});

test("a date and an amount of time never go on to the next line, and what is around them does", () => {
  expect(["27 Dec", "4 Nov 2025", "7 min ago", "1 min 35 s", "since 27 Dec at noon", "Order 27", "3 of 5"].map((text) => unbroken(text).replaceAll("\u00a0", "_"))).toEqual(["27_Dec", "4_Nov_2025", "7_min_ago", "1_min_35_s", "since 27_Dec at noon", "Order 27", "3 of 5"]);
});
