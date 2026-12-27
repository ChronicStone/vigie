import { expect, test } from "bun:test";
import { fewerCalls, type Rhythm } from "../../server/api/gone-quiet.ts";

/** Calls of each minute, an hour before and an hour since. */
const hour = (each: (minute: number) => number, minutes = 60) => Array.from({ length: minutes }, (_, i) => each(i));
const alone = (name: string, before: number[], after: number[]): Rhythm => ({ kind: "route", method: "GET", name, before, after });
/** Called by nine people, none of them more than the others: without the one who calls most, eight in nine are left. */
const of = (name: string, before: number[], after: number[]): Rhythm => ({ ...alone(name, before, after), shared: { people: 9, before: before.map((n) => (n * 8) / 9), after: after.map((n) => (n * 8) / 9) } });
/** The rest of the app goes on as it was. */
const others = of("/others", hour(() => 40), hour(() => 40));
const said = (one: Rhythm, beside = others) => fewerCalls([one, beside]).map(({ name, quiet }) => [name, quiet]);

/** The same dice at each run: calls come as they like around a mean. */
function dice(seed: number) {
  let state = seed;
  const next = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  return (mean: number) => { let [n, left] = [-1, 1]; do { n++; left *= next(); } while (left > Math.exp(-mean)); return n; };
}

test("a route called all along that nobody calls since has gone quiet, and its last calls to the old machines do not hide it", () => {
  expect(said(of("/cart", hour(() => 2), hour(() => 0)))).toEqual([["/cart", true]]);
  expect(said(of("/cart", hour(() => 2), hour((i) => (i < 3 ? 2 : 0))))).toEqual([["/cart", true]]);
  expect(said(of("/cart", hour(() => 2), hour(() => 0, 12)))).toEqual([["/cart", true]]);
});

test("half its calls or less, and fewer than in its calmest quarter of an hour, is a drop", () => {
  const [one] = fewerCalls([of("/cart", hour(() => 10), hour(() => 3)), others]);
  expect(one).toMatchObject({ name: "/cart", quiet: false, was: 10, is: 3 });
  expect(said(of("/cart", hour(() => 10), hour(() => 7)))).toEqual([]);
  // Its calls come in waves: a trough is not a drop.
  expect(said(of("/cart", hour((i) => (i < 45 ? 14 : 4)), hour(() => 4)))).toEqual([]);
});

test("too few calls before, too little time since, or calls that came at once say nothing", () => {
  expect(said(of("/export", hour((i) => (i % 4 === 0 ? 1 : 0)), hour(() => 0)))).toEqual([]);
  expect(said(of("/cart", hour(() => 2), hour(() => 0, 6)))).toEqual([]);
  // An import: a thousand calls in ten minutes, then it was done.
  expect(said(of("/import", hour((i) => (i < 10 ? 100 : 0)), hour(() => 0)))).toEqual([]);
  // One person at work for the last half hour, who left.
  expect(said(of("/invoices", hour((i) => (i >= 30 ? 2 : 0)), hour(() => 0)))).toEqual([]);
  expect(said(of("/new", hour(() => 0), hour(() => 5)))).toEqual([]);
});

test("what one person did is not what a release did", () => {
  // Nobody is named on these calls: it may have been one open tab.
  expect(said(alone("/notifications", hour(() => 2), hour((i) => (i < 5 ? 2 : 0))))).toEqual([]);
  // One person of seven made nearly all of them, and left.
  expect(said({ ...alone("/invoices", hour(() => 6), hour(() => 0)), shared: { people: 7, before: hour((i) => (i % 10 ? 0 : 1)), after: hour(() => 0) } })).toEqual([]);
  // A small app: four people, who went for lunch.
  expect(said({ ...of("/orders", hour(() => 6), hour(() => 0)), shared: { people: 4, before: hour(() => 4), after: hour(() => 0) } })).toEqual([]);
  // The new version no longer says who calls. The calls are still there.
  expect(said({ ...alone("/cart", hour(() => 6), hour(() => 6)), shared: { people: 9, before: hour(() => 5), after: hour(() => 0) } })).toEqual([]);
});

test("a job nobody started by hand is named only when it ran like a clock", () => {
  const job = (name: string, before: number[], after: number[]): Rhythm => ({ ...alone(name, before, after), kind: "job", method: "" });
  const jobs = job("mail.send", hour(() => 9), hour(() => 9));
  const named = (one: Rhythm) => fewerCalls([one, jobs]).map(({ name, quiet }) => [name, quiet]);
  expect(named(job("stock.sync", hour((i) => (i % 2 ? 0 : 1)), hour(() => 0)))).toEqual([["stock.sync", true]]);
  expect(named(job("export.write", hour((i) => (i % 7 < 3 ? 2 : 0)), hour(() => 0)))).toEqual([]);
});

test("when the whole app is called less, no route is named for it", () => {
  const evening = of("/others", hour(() => 40), hour(() => 4));
  expect(said(of("/cart", hour(() => 10), hour(() => 2)), evening)).toEqual([]);
  expect(said(of("/cart", hour(() => 1), hour(() => 0)), evening)).toEqual([]);
});

test("an import that is over does not pass for an evening, and an evening is still one", () => {
  const menu = of("/menu", hour(() => 22), hour(() => 7));
  const imported = of("/import", hour((i) => (i < 10 ? 200 : 0)), hour(() => 0));
  const named = (...all: Rhythm[]) => fewerCalls(all).map(({ name }) => name);
  expect(named(menu, others, imported)).toEqual(["/menu"]);
  // Two hundred routes with a few calls each: together they say the app is called less, though none of them is called all along.
  const rare = (since: number) => Array.from({ length: 200 }, (_, i) => of(`/rare/${i}`, hour((m) => (m % 6 === i % 6 ? 3 : 0)), hour((m) => (m % 6 === i % 6 && i % 5 < since ? 3 : 0))));
  expect(named(menu, imported, ...rare(1))).toEqual([]);
  expect(named(menu, imported, ...rare(5))).toEqual(["/menu"]);
});

test("a thousand releases that change nothing name no route, among sixty of every pace", () => {
  const roll = dice(7);
  let named = 0;
  for (let release = 0; release < 1000; release++) {
    const since = 10 + (release % 51);
    named += fewerCalls(Array.from({ length: 60 }, (_, i) => {
      const mean = 0.1 * 1.12 ** i;
      return of(`/${i}`, hour(() => roll(Math.min(mean, 60))), hour(() => roll(Math.min(mean, 60)), since));
    })).length;
  }
  expect(named).toBe(0);
}, 30_000);
