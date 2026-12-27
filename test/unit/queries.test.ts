import { expect, test } from "bun:test";
import { hideValues, withoutValues } from "../../sdk/queries.ts";
import { redactQueries } from "../../server/lib/secrets.ts";

const FAILED = 'Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: Ada Byron,1815-12-10';

test("what was in the query goes, the query stays", () => {
  expect(withoutValues(FAILED)).toBe('Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: [REDACTED]');
});

test("in a stack, also when a value has lines of its own, and the frames stay", () => {
  const stack = `DrizzleQueryError: ${FAILED}\nsecond line of a note\n    at insert (app/people.ts:3:1)\n    at pay (app/pay.ts:9:2)`;
  expect(withoutValues(stack)).toBe('DrizzleQueryError: Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: [REDACTED]\n    at insert (app/people.ts:3:1)\n    at pay (app/pay.ts:9:2)');
});

test("each error of a chain", () => {
  expect(withoutValues(`${FAILED}\n    at a (a.ts:1:1)\ncaused by: ${FAILED}\n    at b (b.ts:1:1)`)).not.toMatch(/Ada|1815/);
});

test("a query without values stays as it is", () => {
  const text = "Failed query: select 1\nparams: ";
  expect(withoutValues(text)).toBe(text);
});

test("Postgres names the column and not who was in it, and an id stays", () => {
  expect(withoutValues("Key (name, born)=(Ada Byron, 1815-12-10) already exists.")).toBe("Key (name, born)=([REDACTED]) already exists.");
  expect(withoutValues("Key (name)=(Ada (Byron)) already exists.")).toBe("Key (name)=([REDACTED]) already exists.");
  const byId = 'Key (order_id)=(o_12) is not present in table "orders".';
  expect(withoutValues(byId)).toBe(byId);
});

test("every text of an event, however deep, and one that holds itself", () => {
  const event: Record<string, unknown> = { message: "ok", error: { message: FAILED, cause: { detail: "Key (name)=(Ada) already exists." } }, tries: [FAILED] };
  event.self = event;
  hideValues(event);
  expect(JSON.stringify({ ...event, self: 0 })).not.toMatch(/Ada|1815/);
  expect(event.message).toBe("ok");
});

test("Vigie does it too when it receives one, and counts it", () => {
  let found = 0;
  expect(redactQueries(`DrizzleQueryError: ${FAILED}`, () => found++)).not.toMatch(/Ada|1815/);
  expect(found).toBe(1);
});

test("a long text is read once", () => {
  const long = `Failed query: ${"select a, ".repeat(20_000)}`.repeat(4);
  const began = performance.now();
  withoutValues(long);
  withoutValues("Key (".repeat(100_000));
  expect(performance.now() - began).toBeLessThan(400);
});
