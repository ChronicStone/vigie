import { beforeEach, expect, test } from "bun:test";
import { db } from "../../server/state/db.ts";
import { deafIn, hears, refuses, takes } from "../../server/state/hearing.ts";

/** When Vigie could not hear, by its own notes. */
const [SECOND, MIN] = [1000, 60_000];
const T = 1_800_000_000_000;
beforeEach(() => {
  db.exec("DELETE FROM deaf; DELETE FROM settings WHERE key = 'heard_until'");
  hears(T - 60 * MIN);
  db.exec("DELETE FROM deaf");
});

test("an app that sends once a minute is refused once: Vigie is deaf until it takes one again", () => {
  refuses("logs", T);
  expect(deafIn(T - 5 * MIN, T + MIN)).toBeNull();
  // Room for metrics says nothing of logs.
  takes("metrics", T + 30 * SECOND);
  expect(deafIn(T - 5 * MIN, T + MIN)).toBeNull();
  takes("logs", T + MIN);
  expect(deafIn(T - 5 * MIN, T + 2 * MIN)).toEqual({ from: T, to: T + MIN });
});

test("refusals in a row are one time, and those that go on are known while they do", () => {
  for (let at = 0; at <= 40; at++) refuses("logs", T + at * SECOND);
  expect(deafIn(T - MIN, T + 41 * SECOND)).toEqual({ from: T, to: T + 40 * SECOND });
  takes("logs", T + 41 * SECOND);
  expect(db.query("SELECT count(*) AS n FROM deaf").get()).toEqual({ n: 1 });
});

test("a note that cannot be written stops nothing, and least of all a start", () => {
  db.exec("PRAGMA query_only = ON");
  try {
    expect(() => hears(T)).not.toThrow();
  } finally {
    db.exec("PRAGMA query_only = OFF");
  }
  hears(T);
  expect(deafIn(T - 60 * MIN, T)).toEqual({ from: T - 60 * MIN, to: T });
});
