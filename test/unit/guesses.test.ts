import { expect, test } from "bun:test";
import { Guesses } from "../../server/auth/guesses.ts";

test("the count starts again after 15 minutes, and when the password was right", () => {
  const guesses = new Guesses();
  const at = 1e12;
  const later = at + 15 * 60_000;
  for (let i = 0; i < 10; i++) expect(guesses.try("ada", at)).toBe(0);
  expect(guesses.try("ada", at + 60_000)).toBe(840);
  expect(guesses.try("lea", at + 60_000)).toBe(0);
  for (let i = 0; i < 10; i++) expect(guesses.try("ada", later)).toBe(0);
  expect(guesses.try("ada", later)).toBe(900);
  guesses.forget("ada");
  expect(guesses.try("ada", later)).toBe(0);
});
