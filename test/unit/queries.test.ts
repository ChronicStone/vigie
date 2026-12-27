import { expect, test } from "bun:test";
import { secretAddresses } from "../../sdk/addresses.ts";
import { hideInSpan, hideValues, withoutValues } from "../../sdk/queries.ts";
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

test("a value that Postgres could not read, or MySQL has already", () => {
  expect(withoutValues('invalid input syntax for type date: "Ada "the" Byron"')).toBe("invalid input syntax for type date: \"[REDACTED]\"");
  expect(withoutValues('invalid input value for enum "Status": "Ada"\n    at a (a.ts:1:1)')).toBe('invalid input value for enum "Status": "[REDACTED]"\n    at a (a.ts:1:1)');
  expect(withoutValues('date/time field value out of range: "1815-13-40"')).toBe("date/time field value out of range: \"[REDACTED]\"");
  expect(withoutValues('value "0612345678" is out of range for type integer')).toBe("value \"[REDACTED]\" is out of range for type integer");
  expect(withoutValues("Duplicate entry 'ada@lovelace.org' for key 'people.email'")).toBe("Duplicate entry '[REDACTED]' for key 'people.email'");
});

test("a step says its address without what opens a door", () => {
  secretAddresses({ paths: ["/reset-password/*", "hooks"], names: ["code"] });
  const span = {
    name: "GET /reset-password/abc123",
    attributes: { "url.full": "https://shop.test/reset-password/abc123?next=home&token=t0k", "url.query": "code=c0de&page=2", "http.route": "/reset-password/:token", "http.request.method": "GET", size: 3 },
    events: [{ attributes: { "exception.message": "no such link /hooks/abc123" } }],
    status: { message: "refused ?token=t0k" },
  };
  hideInSpan(span);
  secretAddresses({});
  expect(span).toEqual({
    name: "GET /reset-password/[REDACTED]",
    attributes: { "url.full": "https://shop.test/reset-password/[REDACTED]?next=home&token=[REDACTED]", "url.query": "code=[REDACTED]&page=2", "http.route": "/reset-password/:token", "http.request.method": "GET", size: 3 },
    events: [{ attributes: { "exception.message": "no such link /hooks/[REDACTED]" } }],
    status: { message: "refused ?token=[REDACTED]" },
  });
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
  withoutValues('invalid input syntax for type date: "'.repeat(40_000));
  withoutValues("Duplicate entry '".repeat(80_000));
  withoutValues('value "'.repeat(80_000) + "out of range");
  expect(performance.now() - began).toBeLessThan(400);
});
