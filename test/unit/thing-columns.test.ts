/** A list of orders is never wider than its block: the columns that matter less leave first. */
import { expect, test } from "bun:test";
import { columnsFor } from "../../web/src/definitions/things.tsx";
import { fitting } from "../../web/src/kit/table.tsx";

const FACTS = [{ label: "Total", kind: "money" }, { label: "Status" }, { label: "Articles", kind: "number" }, { label: "Customer" }, { label: "Paid", kind: "time" }] as Parameters<typeof columnsFor>[1];
/** The rooms a block has in a window of 1440, 1181, 901, 900, 768, 700, 641 and 601 px, and whether that window is a slim one. */
const WINDOWS = [[1206, false], [947, false], [827, false], [826, true], [694, true], [626, true], [567, true], [527, true]] as const;
const listIn = ([room, slim]: (typeof WINDOWS)[number]) => { const { shown, tight } = fitting(columnsFor("Order", FACTS, true, false, slim), room); return { shown: shown.map(({ header, meta }) => ({ header: String(header), meta })), tight, room }; };

test("the columns there are fit in every window, those of a phone's widths too", () => {
  for (const window of WINDOWS) {
    const { shown, tight, room } = listIn(window);
    // Where the table is tight its first and its last column are 4 px wider.
    const least = shown.reduce((sum, { meta }) => sum + Number.parseFloat(/[\d.]+(?=px)/.exec((tight && meta?.phone) || meta!.width!)![0]), tight ? 8 : 0);
    expect({ room, isWider: least > room }).toEqual({ room, isWider: false });
  }
});

test("a page of several is not sorted by any column: the order would be of that page alone", () => {
  for (const [narrow, slim] of [[false, false], [false, true], [true, true]] as const) expect(columnsFor("Order", FACTS, false, narrow, slim).filter((column) => column.enableSorting !== false)).toEqual([]);
  expect(columnsFor("Order", FACTS, true, false, false).every(({ enableSorting }) => enableSorting)).toBe(true);
});

test("who it is for, what is paid and where it failed are in all of them, what is counted leaves before its status", () => {
  const seen = WINDOWS.map((window) => listIn(window).shown.map(({ header }) => header));
  for (const heads of seen) expect(heads).toEqual(expect.arrayContaining(["Order", "Customer", "Total", "Failed at", "Last"]));
  expect(seen[1]).toEqual(["Order", "Customer", "Status", "Total", "Articles", "Failed at", "Last"]);
  expect(seen[2]).toEqual(["Order", "Customer", "Status", "Total", "Failed at", "Last"]);
  expect(seen[6]).toEqual(["Order", "Customer", "Total", "Failed at", "Last"]);
});
