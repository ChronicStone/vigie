import { expect, test } from "bun:test";
import { saysPast } from "../../server/alerts.ts";

test("those who may not be named are counted, one or many", () => {
  const says = (of: string, total: number, more = false) => saysPast({} as never, { of: [of], total, more, rows: [{ by: {}, value: 1, counted: 1 }] } as never);
  expect([says("user", 1), says("user", 2), says("account", 1), says("route", 1), says("account", 50, true)]).toEqual(["1 person", "2 people", "1 customer", "1 group", "50 or more customers"]);
});
