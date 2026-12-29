import { expect, test } from "bun:test";
import type { CustomerRow } from "@server/api/customers.ts";
import { columnsFor } from "../../web/src/customers/list.tsx";

const NOW = 1_800_000_000_000;
const sorted = (isTrouble: boolean) => columnsFor([NOW - 3_600_000, NOW], isTrouble).filter(({ enableSorting }) => enableSorting !== false).map(({ id, ...column }) => id ?? ("accessorKey" in column && column.accessorKey));

test("customers are sorted by who they are, how much they asked and when they were seen", () => {
  expect(sorted(false)).toEqual(["name", "when", "seen"]);
  // Under "In trouble" the worst comes first, and what is wrong is a sentence.
  expect(sorted(true)).toEqual(["name", "seen"]);
});

test("whoever is there now was seen last", () => {
  const seen = columnsFor([NOW - 3_600_000, NOW], false).at(-1)!;
  const of = "accessorFn" in seen ? seen.accessorFn : undefined;
  const at = (isHere: boolean, seen: number) => Number(of?.({ isHere, seen } as CustomerRow, 0));
  expect(at(true, NOW - 60_000)).toBeGreaterThan(at(false, NOW - 1000));
});
