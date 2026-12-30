/** An outcome that Vigie does not count: said once while the app is written, and lost for nobody. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { nearest, sayOutcome } from "../../sdk/outcomes.ts";
import { hear, openLog, type Seen } from "../../sdk/recorder.ts";
import { run } from "../../sdk/run.ts";

const { warn } = console;
const { NODE_ENV } = process.env;
let said: string[] = [];
beforeEach(() => {
  said = [];
  console.warn = (text: string) => void said.push(text);
});
afterEach(() => {
  console.warn = warn;
  process.env.NODE_ENV = NODE_ENV;
});

test("in development it is said once, with the words there are and the nearest one", async () => {
  process.env.NODE_ENV = "development";
  const heard: Seen[] = [];
  const stop = hear((seen) => heard.push(seen));
  for (let i = 0; i < 3; i++) run("labels.find", () => void openLog()!.set({ outcome: "not-found" }));
  stop();
  expect(said).toEqual(['[vigie] The outcome "not-found" of labels.find is none that Vigie counts: succeeded, failed, denied, skipped, retry. The nearest is "skipped". A word of your own fits in `reason`.']);
});

test("in production and in a test it says nothing, and what was written stays", () => {
  for (const environment of ["production", "test"]) {
    process.env.NODE_ENV = environment;
    const event = { operation: "labels.find", outcome: "lost-in-the-post" };
    sayOutcome(event);
    expect(event.outcome).toBe("lost-in-the-post");
  }
  expect(said).toEqual([]);
});

test("the words that are counted, those that are not the app's, and the fields of its own events are left alone", () => {
  process.env.NODE_ENV = "development";
  for (const outcome of ["succeeded", "failed", "denied", "skipped", "retry", "aborted", "recovered", "", 7]) sayOutcome({ outcome });
  sayOutcome({ outcome: "exchanged", operation: "order.returned", "vigie.is": "event" });
  expect(said).toEqual([]);
});

test("the nearest is the one that is meant", () => {
  const meant = { ok: "succeeded", found: "succeeded", SUCCESS: "succeeded", unsuccessful: "failed", timeout: "failed", ignored: "skipped", duplicate: "skipped", "not-found": "skipped", forbidden: "denied", rejected: "denied", requeued: "retry" };
  for (const [word, known] of Object.entries(meant)) expect([word, nearest(word)]).toEqual([word, known]);
  expect(nearest("blue")).toBeUndefined();
});
