import { expect, test } from "bun:test";
import { readOnce, readOnceClean } from "../../sdk/again.ts";

test("a text that comes back is read once, and one that never does is forgotten", () => {
  let read = 0;
  const upper = readOnce((text) => (read++, text.toUpperCase()));
  expect([upper("select 1"), upper("select 1"), read]).toEqual(["SELECT 1", "SELECT 1", 1]);
  for (let i = 0; i < 1_000; i++) {
    upper(`select ${i} from orders`);
    upper("select 1");
  }
  expect(read).toBe(1_001);
  for (let i = 0; i < 5_000; i++) upper(`select ${i} from customers`);
  read = 0;
  expect([upper("select 1"), read]).toEqual(["SELECT 1", 1]);
});

test("a text too long to keep, or that had something to hide, is read each time", () => {
  let read = 0;
  const hide = readOnceClean((text) => (read++, text.replace("secret", "*")));
  const long = "a".repeat(10_000);
  expect([hide(long) === long, hide(long) === long, hide("my secret"), hide("my secret"), read]).toEqual([true, true, "my *", "my *", 4]);
});
