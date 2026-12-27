import { expect, test } from "bun:test";
import { momentOf, written } from "@web/lib/moment.ts";

const now = new Date(2026, 11, 25, 5, 20, 41).getTime();
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).getTime();

test("a moment is read as a person types it", () => {
  expect(momentOf("now", now)).toBe(now);
  expect(momentOf("14:02", now)).toBe(at(2026, 11, 25, 14, 2));
  expect(momentOf("yesterday 9:05", now)).toBe(at(2026, 11, 24, 9, 5));
  expect(momentOf("25 Dec 14:02", now)).toBe(at(2026, 11, 25, 14, 2));
  expect(momentOf(" 3 january, 08:00", now)).toBe(at(2027, 0, 3, 8, 0));
  expect(momentOf("20 Oct 2024 14:02", now)).toBe(at(2024, 9, 20, 14, 2));
  expect(momentOf("20 Oct", now)).toBe(at(2026, 9, 20, 0, 0));
});

test("what is no moment is refused, not guessed", () => {
  for (const text of ["", " ", "soon", "25:00", "14:61", "31 Feb 10:00", "12 foo 10:00", "14:02 25 Dec", "25"]) expect(momentOf(text, now)).toBeNull();
});

test("what is written is read back to the same minute", () => {
  for (const one of [at(2026, 11, 25, 5, 6), at(2027, 0, 2, 0, 0), at(2024, 9, 20, 23, 59)]) expect(momentOf(written(one, now), now)).toBe(one);
  expect(written(at(2026, 11, 25, 5, 6), now)).toBe("25 Dec 05:06");
  expect(written(at(2024, 9, 20, 23, 59), now)).toBe("20 Oct 2024 23:59");
});
