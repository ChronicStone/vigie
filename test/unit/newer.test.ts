import { expect, test } from "bun:test";
import { needsNewer } from "../../cli/newer.ts";
import { app } from "../support/app.ts";

test("a Vigie that is older is told which word it lacks, and one that knows it is told nothing", () => {
  const said = app({ logs: { cart: {} as never } });
  expect(needsNewer(said, "2.3.1")).toEqual([{ at: "logs/cart", says: "`defineLogRenderer` needs Vigie 2.4. This one is 2.3.1." }]);
  // Before 2.4, one did not say its version.
  expect(needsNewer(said, undefined)).toHaveLength(1);
  expect(needsNewer(said, "2.4.0")).toEqual([]);
  expect(needsNewer(app(), "2.3.1")).toEqual([]);
});
