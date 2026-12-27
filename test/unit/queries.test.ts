import { expect, test } from "bun:test";
import { secretAddresses, withoutSecrets } from "../../sdk/addresses.ts";
import { hideInSpan, hideValues, withoutValues } from "../../sdk/queries.ts";
import { redactQueries } from "../../server/lib/secrets.ts";

const FAILED =
  'Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: Ada Byron,1815-12-10';

test("what was in the query goes, the query stays", () => {
  expect(withoutValues(FAILED)).toBe(
    'Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: [REDACTED]',
  );
});

test("in a stack, also when a value has lines of its own, and the frames stay", () => {
  const stack = `DrizzleQueryError: ${FAILED}\nsecond line of a note\n    at insert (app/people.ts:3:1)\n    at pay (app/pay.ts:9:2)`;
  expect(withoutValues(stack)).toBe(
    'DrizzleQueryError: Failed query: insert into "people" ("name", "born") values ($1, $2)\nparams: [REDACTED]\n    at insert (app/people.ts:3:1)\n    at pay (app/pay.ts:9:2)',
  );
});

test("each error of a chain", () => {
  expect(
    withoutValues(`${FAILED}\n    at a (a.ts:1:1)\ncaused by: ${FAILED}\n    at b (b.ts:1:1)`),
  ).not.toMatch(/Ada|1815/);
});

test("a value that begins with a space, has lines that look like a stack, or is written in JSON", () => {
  expect(withoutValues("Failed query: select 1\nparams:  Ada")).toBe(
    "Failed query: select 1\nparams: [REDACTED]",
  );
  expect(
    withoutValues("Failed query: select 1\nparams: we met\n  at noon, Ada\n    at a (a.ts:1:1)"),
  ).toBe("Failed query: select 1\nparams: [REDACTED]\n    at a (a.ts:1:1)");
  expect(withoutValues(JSON.stringify({ message: FAILED, ok: true }))).toBe(
    '{"message":"Failed query: insert into \\"people\\" (\\"name\\", \\"born\\") values ($1, $2)\\nparams: [REDACTED]","ok":true}',
  );
});

test("a query without values stays as it is", () => {
  const text = "Failed query: select 1\nparams: ";
  expect(withoutValues(text)).toBe(text);
});

test("Postgres names the column and not who was in it, and an id stays", () => {
  expect(withoutValues("Key (name, born)=(Ada Byron, 1815-12-10) already exists.")).toBe(
    "Key (name, born)=([REDACTED]) already exists.",
  );
  expect(withoutValues("Key (name)=(Ada (Byron)) already exists.")).toBe(
    "Key (name)=([REDACTED]) already exists.",
  );
  const byId = 'Key (order_id)=(o_12) is not present in table "orders".';
  expect(withoutValues(byId)).toBe(byId);
});

test("a value that Postgres could not read, or MySQL has already", () => {
  expect(withoutValues('invalid input syntax for type date: "Ada "the" Byron"')).toBe(
    'invalid input syntax for type date: "[REDACTED]"',
  );
  expect(withoutValues('invalid input value for enum "Status": "Ada"\n    at a (a.ts:1:1)')).toBe(
    'invalid input value for enum "Status": "[REDACTED]"\n    at a (a.ts:1:1)',
  );
  expect(withoutValues('date/time field value out of range: "1815-13-40"')).toBe(
    'date/time field value out of range: "[REDACTED]"',
  );
  expect(withoutValues('value "0612345678" is out of range for type integer')).toBe(
    'value "[REDACTED]" is out of range for type integer',
  );
  expect(withoutValues("Duplicate entry 'ada@lovelace.org' for key 'people.email'")).toBe(
    "Duplicate entry '[REDACTED]' for key 'people.email'",
  );
});

test("what Postgres says of a row, an index or a value of another shape", () => {
  expect(withoutValues("Key (lower(name))=(Zoe) already exists.")).toBe(
    "Key (lower(name))=([REDACTED]) already exists.",
  );
  expect(
    withoutValues(
      "Key (room, during)=(1, Zoe) conflicts with existing key (room, during)=(1, Ada).",
    ),
  ).toBe(
    "Key (room, during)=([REDACTED]) conflicts with existing key (room, during)=([REDACTED]).",
  );
  expect(withoutValues(`Key (note)=(${"Zoe ".repeat(1_000)}) already exists.`)).toBe(
    "Key (note)=([REDACTED]) already exists.",
  );
  expect(
    withoutValues('invalid input syntax for type integer: "12 rue\nZoe"\n    at a (a.ts:1:1)'),
  ).toBe('invalid input syntax for type integer: "[REDACTED]"\n    at a (a.ts:1:1)');
  expect(withoutValues('invalid input syntax for type integer: "Zo')).toBe(
    'invalid input syntax for type integer: "[REDACTED]',
  );
  expect(withoutValues('malformed array literal: "Zoe"')).toBe(
    'malformed array literal: "[REDACTED]"',
  );
  expect(withoutValues("Failing row contains (1, Zoe (Ada), null).")).toBe(
    "Failing row contains ([REDACTED]).",
  );
  expect(
    withoutValues(
      'invalid input syntax for type json, Token "Zoe" is invalid.\nJSON data, line 1: {"name":Zoe...',
    ),
  ).toBe(
    'invalid input syntax for type json, Token "[REDACTED]" is invalid.\nJSON data, line 1: [REDACTED]',
  );
});

test("MySQL, a value under two functions, a row on two lines, and the rest of an ordinary log", () => {
  expect(withoutValues("Incorrect date value: 'Zoe' for column 'born' at row 1")).toBe(
    "Incorrect date value: '[REDACTED]' for column 'born' at row 1",
  );
  expect(withoutValues('Token "Zoe" is invalid.')).toBe('Token "[REDACTED]" is invalid.');
  expect(withoutValues("Key (lower(btrim(name)))=(Zoe) already exists.")).toBe(
    "Key (lower(btrim(name)))=([REDACTED]) already exists.",
  );
  expect(withoutValues("Key (note)=(a (b)\nZoe) already exists.")).toBe(
    "Key (note)=([REDACTED]) already exists.",
  );
  expect(withoutValues("Duplicate entry 'A-12' skipped\nimported 40 rows\ntook 3 s")).toBe(
    "Duplicate entry '[REDACTED]' skipped\nimported 40 rows\ntook 3 s",
  );
  expect(withoutValues("cache key (tenant)=(acme) missed\nread 40 rows")).toBe(
    "cache key (tenant)=([REDACTED]) missed\nread 40 rows",
  );
  expect(withoutValues("Key (id)=(7) already exists.\nKey (name)=(Zoe) already exists.")).toBe(
    "Key (id)=(7) already exists.\nKey (name)=([REDACTED]) already exists.",
  );
});

test("a value with a dash or a blank line does not end the query", () => {
  expect(redactQueries("INSERT INTO users (name, password) VALUES ('Ada - x', 'S3cret')")).toBe(
    "INSERT INTO users (name, password) VALUES (?, ?)",
  );
  expect(
    withoutValues("insert into people (name, note) values ('Ada - x', 'S3cret') - duplicate key"),
  ).toBe("insert into people (name, note) values (?, ?) - duplicate key");
  expect(
    withoutValues(
      "insert into people (name, note) values ('See you\n\nat noon', 'S3cret') - duplicate key",
    ),
  ).toBe("insert into people (name, note) values (?, ?) - duplicate key");
  expect(withoutValues("insert into people (name, note) values ('Ada - x', 'S3cret')")).toBe(
    "insert into people (name, note) values (?, ?)",
  );
  expect(withoutValues("update a set b = c - 1 where d = 'Zoe' - no such column: b")).toBe(
    "update a set b = c - ? where d = ? - no such column: b",
  );
});

test("a name of the app is only that name", () => {
  secretAddresses({ names: ["code"] });
  const said = withoutSecrets("/x?country_code=FR&error_code=E12&promo-code=X&code=abc");
  secretAddresses({});
  expect(said).toBe("/x?country_code=FR&error_code=E12&promo-code=X&code=[REDACTED]");
});

test("Knex writes the values in the query itself", () => {
  expect(
    withoutValues(
      `insert into "people" ("name", "age") values ('Zoe', 36) - duplicate key value violates unique constraint "people_name"\n    at a (a.ts:1:1)`,
    ),
  ).toBe(
    `insert into "people" ("name", "age") values (?, ?) - duplicate key value violates unique constraint "people_name"\n    at a (a.ts:1:1)`,
  );
  const span = { attributes: { "db.query.text": "select a - b from t limit 10" } };
  hideInSpan(span);
  expect(span.attributes["db.query.text"]).toBe("select a - b from t limit 10");
});

test("ordinary text stays", () => {
  for (const text of [
    'The value "12" is fine',
    "key (a) = b",
    'Token "next" was read',
    "GET /orders?tokens=3&design=blue&page_token_count=2",
    "select a page from the list - or none",
  ])
    expect(withoutSecrets(withoutValues(text))).toBe(text);
});

test("a secret with something in front of its name, or in a form", () => {
  for (const name of [
    "X-Amz-Signature",
    "client_secret",
    "X-Amz-Security-Token",
    "session_token",
    "user[password]",
    "user%5Bpassword%5D",
    "accessToken",
  ])
    expect(withoutSecrets(`https://a.test/x?${name}=abc&page=2`)).toBe(
      `https://a.test/x?${name}=[REDACTED]&page=2`,
    );
  expect(withoutSecrets("https://a.test/#access_token=abc")).toBe(
    "https://a.test/#access_token=[REDACTED]",
  );
});

test("a step says its address without what opens a door", () => {
  secretAddresses({ paths: ["/reset-password/*", "hooks"], names: ["code"] });
  const span = {
    name: "GET /reset-password/abc123",
    attributes: {
      "url.full": "https://shop.test/reset-password/abc123?next=home&token=t0k",
      "url.query": "code=c0de&page=2",
      "http.route": "/reset-password/:token",
      "http.request.method": "GET",
      size: 3,
    },
    events: [{ attributes: { "exception.message": "no such link /hooks/abc123" } }],
    status: { message: "refused ?token=t0k" },
  };
  hideInSpan(span);
  secretAddresses({});
  expect(span).toEqual({
    name: "GET /reset-password/[REDACTED]",
    attributes: {
      "url.full": "https://shop.test/reset-password/[REDACTED]?next=home&token=[REDACTED]",
      "url.query": "code=[REDACTED]&page=2",
      "http.route": "/reset-password/:token",
      "http.request.method": "GET",
      size: 3,
    },
    events: [{ attributes: { "exception.message": "no such link /hooks/[REDACTED]" } }],
    status: { message: "refused ?token=[REDACTED]" },
  });
});

test("every text of an event, however deep, and one that holds itself", () => {
  const event: Record<string, unknown> = {
    message: "ok",
    error: { message: FAILED, cause: { detail: "Key (name)=(Ada) already exists." } },
    tries: [FAILED],
  };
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
  withoutValues("Failed query: ".repeat(40_000));
  withoutValues("Failed query: \nparams: a".repeat(40_000));
  withoutValues(`Failed query: \nparams: a${"\n  at ".repeat(80_000)}`);
  withoutValues("Key (".repeat(100_000));
  withoutValues("Key (a)=(b\n".repeat(60_000));
  withoutValues('invalid input syntax for type a: "b\n'.repeat(30_000));
  withoutValues('value "a\n'.repeat(80_000) + "out of range");
  withoutValues("Failing row contains (a\n".repeat(30_000));
  withoutValues(`insert into a ${" - ".repeat(150_000)}`);
  withoutSecrets("?a_".repeat(200_000) + "=");
  withoutValues('invalid input syntax for type date: "'.repeat(40_000));
  withoutValues("Duplicate entry '".repeat(80_000));
  withoutValues('value "'.repeat(80_000) + "out of range");
  redactQueries(`insert into a ${'insert into a values (Token "'.repeat(12_000)}`);
  expect(performance.now() - began).toBeLessThan(1_000);
});
