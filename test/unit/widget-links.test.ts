import { expect, test } from "bun:test";
import { defaultParseSearch, defaultStringifySearch, isRedirect } from "@tanstack/react-router";
import { type AskTile, type Board, boardOf, chartAt, readDefinition } from "../../server/boards/board.ts";
import { boardSearch } from "@web/boards/search.ts";
import { Route } from "../../web/src/routes/_app.dashboards.$id.widget.$index.tsx";

/** What the page reads of an address, and what the router writes back. */
const opened = (address: string) => { const search = boardSearch.parse(defaultParseSearch(address)); return { search, address: defaultStringifySearch(search) }; };
/** Where the old address of one widget leads. */
function ledTo(id: string, index: string) {
  try {
    void Route.options.beforeLoad!({ params: { id, index }, search: { env: "PRD" } } as never);
  } catch (thrown) {
    if (isRedirect(thrown)) return thrown.options as unknown as { to: string; params: { id: string }; search: { edit: true; chart: string; env: string } };
  }
  throw new Error("It leads nowhere");
}
const chart = (id: string): AskTile & { span: number } => ({ id, title: id, as: "lines", span: 6, ask: { from: "requests", measure: "count" } });
const made = boardOf([{ tiles: [chart("00"), chart("01")] }, { tiles: [chart("10"), chart("11")] }]);
const kept = (n: number): Board => readDefinition(JSON.stringify({ widgets: Array.from({ length: n }, (_, i) => ({ type: "bars", title: `${i}`, sql: "select 1" })) }));

test("an id that reads as a number stays in the address, and selects its chart", () => {
  const { search, address } = opened("?edit=true&chart=10");
  expect(address).toBe("?edit=true&chart=10");
  expect(chartAt(made, search.chart!)).toBe("10");
  for (const id of ["00", "w0", "9f3c2ab1"]) expect(opened(`?chart=${id}`)).toEqual({ search: { chart: id }, address: `?chart=${id}` });
});

test("the old link to a widget opens its dashboard with that widget selected", () => {
  const { to, params, search } = ledTo("storefront", "0");
  expect({ to, params, search }).toEqual({ to: "/dashboards/$id", params: { id: "storefront" }, search: { env: "PRD", edit: true, chart: "w0" } });
  // One that was written as widgets keeps the number of each, wherever it was moved since.
  const old = kept(3);
  expect(chartAt({ ...old, sheet: old.sheet.toReversed() }, search.chart)).toBe("w0");
  // One that was made on screen has ids of its own: its widgets are counted as one reads.
  expect([0, 1, 2, 3].map((n) => chartAt(made, ledTo("storefront", `${n}`).search.chart))).toEqual(["00", "01", "10", "11"]);
});

test("a widget that is gone selects nothing, never its neighbour", () => {
  const { w1: _, ...tiles } = kept(3).tiles;
  const without: Board = { sheet: kept(3).sheet, tiles };
  expect(chartAt(without, "w1")).toBeUndefined();
  expect(chartAt(made, "w4")).toBeUndefined();
  expect(chartAt(made, "gone")).toBeUndefined();
});
