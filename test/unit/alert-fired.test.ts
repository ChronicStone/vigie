import { describe, expect, test } from "bun:test";
import type { IncidentRow } from "../../server/api/incidents.ts";
import { daysOf, firedOf } from "../../web/src/alerts/fired.ts";
import { titleOver } from "../../web/src/alerts/words.ts";

const HOUR = 3_600_000;
const now = new Date(2026, 11, 27, 20, 30).getTime();
let id = 1;
const fired = (alert: string, from: number, to: number | null, more: Partial<IncidentRow> = {}): IncidentRow => ({ id: id++, alert, name: alert, kind: "queue", watches: "bank.ingest", mono: true, measure: "Runs", unit: "", value: null, line: null, under: false, from, to, top: null, right: false, owner: null, did: "", who: "", against: null, ...more });
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

describe("one line for each alert", () => {
  const rows = [fired("results", at(24, 7), at(24, 8)), fired("results", at(27, 7), at(27, 7, 26)), fired("waits", at(20, 9), at(20, 10), { right: true }), fired("waits", at(19, 9), null)];
  test("what fires now is first, then the last to fire", () => {
    expect(firedOf(rows, now).map(({ alert, all, open }) => [alert, all.length, open !== null])).toEqual([["waits", 2, true], ["results", 2, false]]);
  });
  test("how long in all, what is not over up to now, and how many somebody acted on", () => {
    const [waits, results] = firedOf(rows, now);
    expect(results).toMatchObject({ lasted: HOUR + 26 * 60_000, last: at(27, 7), acted: 0 });
    expect(waits).toMatchObject({ lasted: HOUR + now - at(19, 9), acted: 1 });
  });
  test("each time, the latest first", () => {
    expect(firedOf(rows, now)[1]!.all.map(({ from }) => from)).toEqual([at(27, 7), at(24, 7)]);
  });
});

test("a name that begins with what it watches does not say it twice", () => {
  expect(titleOver("GET /cart runs at most 20 queries", "GET /cart")).toBe("Runs at most 20 queries");
  expect(titleOver("Cart is slow", "GET /cart")).toBe("Cart is slow");
  expect(titleOver("mails", "mails")).toBe("mails");
});

describe("when it fired", () => {
  test("each day counts what fired in it, one across midnight in both, and today is the last", () => {
    expect(daysOf([fired("a", at(27, 0), at(27, 1)), fired("a", at(26, 23, 59), at(27, 1)), fired("a", at(20, 1), at(20, 2))], now, 3)).toEqual([0, 1, 2]);
  });
});
