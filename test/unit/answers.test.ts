/** Each sentence Vigie says: when it is said, on what, and what is said instead. Everything here is invented. */
import { describe, expect, test } from "bun:test";
import { alarmRecord } from "../../server/answers/alarm-record.ts";
import { providerCall } from "../../server/answers/provider-call.ts";
import { releaseEffect } from "../../server/answers/release-effect.ts";
import { repeatedQuery } from "../../server/answers/repeated-query.ts";
import { rightNow } from "../../server/answers/right-now.ts";
import { shared } from "../../server/answers/shared.ts";
import { OWN, slowPart } from "../../server/answers/slow-part.ts";
import { uncaught } from "../../server/answers/uncaught.ts";

describe("a query asked for one at a time", () => {
  const parent = { id: "request", duration: 1_000 };
  const inTurn = (n: number, duration = 20) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, parent: "request", statement: `SELECT * FROM "customer" WHERE id = ${i}`, start: i * duration, duration }));

  test("is said with how many, of what, and how long", () => {
    const answer = repeatedQuery(inTurn(38), [parent])!;
    expect(answer).toMatchObject({ says: "38 reads of customer, asked for one at a time", sure: "certain", proof: ["The same statement ran 38 times, one after the other.", "Together they took 760 ms of 1 s."] });
    expect(answer.spans).toHaveLength(38);
  });
  test("is not said of nine, of queries sent together, or when they take little", () => {
    expect(repeatedQuery(inTurn(9, 50), [parent])).toBeUndefined();
    expect(repeatedQuery(inTurn(38).map((query) => ({ ...query, start: 0 })), [parent])).toBeUndefined();
    expect(repeatedQuery(inTurn(38, 2), [parent])).toBeUndefined();
  });
  test("tells statements apart by their text and not by their values", () => {
    const lists = inTurn(12, 30).map((query, i) => ({ ...query, statement: `INSERT INTO shop.line VALUES (${i}, 'a, b')` }));
    expect(repeatedQuery(lists, [parent])?.says).toBe("12 inserts of line, asked for one at a time");
    expect(repeatedQuery(inTurn(12, 30).map((query, i) => ({ ...query, statement: `SELECT a${i} FROM b${i}` })), [parent])).toBeUndefined();
  });
});

describe("a slow call to a provider", () => {
  const minute = (n: number) => Date.UTC(2026, 11, 24, 14, n);
  const around = (medians: number[], calls = 10) => medians.map((median, i) => ({ at: minute(i), calls, median }));
  const call = { provider: "Parcelo", took: 4_000, at: minute(5), usual: 300 };

  test("is slow for everyone since the minute it changed", () => {
    expect(providerCall({ ...call, minutes: around([300, 310, 3_900, 4_000, 4_100, 4_000]) })?.says).toBe("Parcelo is slow for everyone since 14:02 UTC");
  });
  test("or was alone in it", () => {
    expect(providerCall({ ...call, minutes: around([300, 310, 300, 290, 300, 310]) })?.says).toBe("This one call was slow. Parcelo is normal.");
  });
  test("or nobody can tell, with too few calls around it", () => {
    expect(providerCall({ ...call, minutes: around([4_000, 4_000], 2) })).toMatchObject({ sure: "unexplained", says: "This call was slow. Only 4 calls to Parcelo around it, which is too few to say if it is slow for everyone." });
    expect(providerCall({ ...call, minutes: [] })?.sure).toBe("unexplained");
  });
  test("is nothing to say when it took its usual time, or none is known", () => {
    expect(providerCall({ ...call, took: 400, minutes: around([300]) })).toBeUndefined();
    expect(providerCall({ ...call, usual: 0, minutes: around([300]) })).toBeUndefined();
  });
  test("what came later says nothing about this call", () => {
    expect(providerCall({ ...call, at: minute(1), minutes: around([300, 300, 9_000, 9_000, 9_000]) })?.says).toBe("This one call was slow. Parcelo is normal.");
  });
});

describe("an error in a request or a job", () => {
  const inside = [{ message: "Parcelo refused the address.\nat ship (ship.ts:12)", where: "POST api.parcelo.example" }];
  test("that reached the top was caught by nothing", () => {
    expect(uncaught({ kind: "request", failed: true, message: "Parcelo refused the address. Try another one.", inside })?.says).toBe("Parcelo refused the address, and nothing caught it");
  });
  test("that did not is one it went on after", () => {
    expect(uncaught({ kind: "job", failed: false, inside })?.says).toBe("Parcelo refused the address. The job went on.");
  });
  test("is called the closest one when no cause was recorded", () => {
    expect(uncaught({ kind: "request", failed: true, inside })).toMatchObject({ sure: "unexplained", says: "The request failed with no cause recorded. The closest error is in POST api.parcelo.example: Parcelo refused the address." });
    expect(uncaught({ kind: "request", failed: true, inside: [] })?.says).toBe("The request failed with no cause recorded.");
  });
  test("is nothing to say when there is none", () => expect(uncaught({ kind: "request", failed: false, inside: [] })).toBeUndefined());
});

describe("what occurrences share", () => {
  const all = (n: number, fields: Record<string, string>) => Array.from({ length: n }, () => fields);
  const well = [...all(80, { worker: "worker-1", release: "2.8.0" }), ...all(20, { worker: "worker-2", release: "2.8.0" })];
  test("is said when the rest does not have it", () => {
    expect(shared(all(38, { worker: "worker-2", release: "2.8.0" }), well)).toMatchObject({ says: "All 38 share worker worker-2", proof: ["20% of the 100 that went well have it."] });
  });
  test("is not said of what everything has, of a few, or when one differs", () => {
    expect(shared(all(38, { worker: "worker-1" }), well)).toBeUndefined();
    expect(shared(all(4, { worker: "worker-2" }), well)).toBeUndefined();
    expect(shared([...all(37, { worker: "worker-2" }), { worker: "worker-1" }], well)).toBeUndefined();
    expect(shared(all(38, { worker: "worker-2" }), [])).toBeUndefined();
  });
});

describe("the record of an alarm", () => {
  const over = (fired: number, right = 0, wrong = 0) => alarmRecord({ fired, right, wrong, days: 30 }).says;
  test("says what people made of it", () => {
    expect(over(0)).toBe("Never fired in 30 days");
    expect(over(1)).toBe("Fired once in 30 days");
    expect(over(8)).toBe("Fired 8 times in 30 days, and nobody ever acted");
    expect(over(8, 0, 5)).toBe("Fired 8 times in 30 days, and it was never right");
    expect(over(8, 2, 5)).toBe("Fired 8 times in 30 days, and wrong 5 times out of 7 judged");
    expect(over(8, 6, 1)).toBe("Fired 8 times in 30 days, and right 6 times out of 7 judged");
  });
  test("and does not call a few verdicts a record", () => expect(alarmRecord({ fired: 40, right: 1, wrong: 0, days: 30 })).toMatchObject({ sure: "unexplained" }));
});

describe("a release", () => {
  const release = { version: "2.8.1", before: { errors: 0.2, requests: 900 }, after: { errors: 0.2, requests: 880 }, verdict: "clean", slower: [], cameBack: 0 } as const;
  test("says what it changed, the worst first", () => {
    expect(releaseEffect({ ...release, verdict: "regression", after: { errors: 3.4, requests: 880 } }).says).toBe("3.4% of requests fail since 2.8.1, against 0.2% before");
    const slower = [{ route: "GET /cart", before: 300, after: 600 }, { route: "GET /orders", before: 200, after: 1_800 }];
    expect(releaseEffect({ ...release, verdict: "regression", slower }).says).toBe("GET /orders takes 1.8 s since 2.8.1, against 200 ms before");
    expect(releaseEffect({ ...release, verdict: "changed", cameBack: 2 }).says).toBe("2 fixed issues came back in 2.8.1");
    expect(releaseEffect(release).says).toBe("2.8.1 made nothing slower and broke nothing");
  });
  test("is not called fine on a handful of requests", () => {
    expect(releaseEffect({ ...release, verdict: "unknown", after: { errors: 0, requests: 4 } })).toMatchObject({ sure: "unexplained", says: "Too few requests to compare 2.8.1 with what ran before it" });
  });
});

describe("right now", () => {
  const quiet = { down: 0, started: 0, cameBack: 0, growing: 0, known: 0, firing: 0, late: [], heard: true };
  test("names only what needs someone", () => {
    expect(rightNow({ ...quiet, started: 1, firing: 1, known: 8, late: [{ n: 14, what: "orders" }] })).toMatchObject({
      says: "1 new issue, 1 alert firing and 14 orders late",
      proof: ["8 known issues not counted, because someone already said what to do about them."],
    });
    expect(rightNow(quiet).says).toBe("Nothing needs you");
    expect(rightNow({ ...quiet, late: [{ n: 68, what: "orders", is: "stuck" }, { n: 1, what: "invoice", is: "late" }] }).says).toBe("68 orders stuck and 1 invoice late");
  });
  test("silence is not good news", () => expect(rightNow({ ...quiet, heard: false })).toMatchObject({ sure: "unexplained" }));
});

describe("what slows it down", () => {
  const slow = { traces: 40, took: 2_000 };
  const usual = { traces: 400, took: 200 };
  const parcelo = { part: "Parcelo", slow: 1_700, usual: 100 };
  test("is the part that holds most of the difference", () => {
    expect(slowPart({ parts: [{ part: "SELECT order", slow: 90, usual: 40 }, parcelo], slow, usual })).toMatchObject({ says: "The slow ones wait for Parcelo", sure: "certain", proof: ["The slowest 5% take 2 s, the middle ones 200 ms.", "Parcelo takes 1.7 s of it in the slow ones, 100 ms in the others."] });
    expect(slowPart({ parts: [{ part: OWN, slow: 1_800, usual: 100 }], slow, usual }).says).toBe("The slow ones spend the time in their own code");
  });
  test("is not named when no part holds half of it, when little is slow, or on a few traces", () => {
    expect(slowPart({ parts: [{ part: "Parcelo", slow: 700, usual: 100 }, { part: "SELECT order", slow: 700, usual: 100 }], slow, usual })).toMatchObject({ sure: "unexplained", says: "The slow ones are slower everywhere, not in one part" });
    expect(slowPart({ parts: [parcelo], slow: { traces: 40, took: 230 }, usual }).says).toBe("Nothing slows it down");
    expect(slowPart({ parts: [parcelo], slow: { traces: 4, took: 2_000 }, usual })).toMatchObject({ sure: "unexplained" });
  });
});
