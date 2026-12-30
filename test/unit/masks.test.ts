import { expect, test } from "bun:test";
import { redactEvent, resolveRedactConfig } from "evlog/toolkit";
import { hideInText, masked } from "../../sdk/masks.ts";

/** What masked the events of `@vigiejs/adonis` and `@vigiejs/nestjs` until 2.3. Ours may hide more, and never less. */
const before = resolveRedactConfig(true)!;
const all = resolveRedactConfig({ builtins: ["bearer", "apiKeys", "privateKey", "urlPassword", "iban", "creditCard", "email", "ipv4", "phone", "jwt", "secrets"] } as never)!;
const evlog = (event: object, how = before) => redactEvent(event as never, how) as Record<string, unknown>;

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SAME = [
  "paid with 4242 4242 4242 4242 today", "4111-1111-1111-1111", "4111111111111111", "order 1234567890123456 is no card", "id 3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  "Bearer abcdefghijklmnop0123456789", "authorization: bearer abc.def-ghi_jkl~mno+/==", "Bearer short",
  "ada@shop.example", "from ada.byron+news@mail.shop.example, to b@c.io.", "a@b", "@ada wrote", "user@localhost", "npm i @vigiejs/sdk@2.4.0",
  "FR7630006000011234567890189", "FR76 3000 6000 0112 3456 7890 189", "GB82 WEST 1234 5698 7654 32", "DE89-3704-0044-0532-0130-00", "SKU AB12 is in stock",
  "203.0.113.42", "http://203.0.113.42:8080/a", "127.0.0.1 and 0.0.0.0", "10.0.0.1", "version 1.2.3",
  "+33 6 12 34 56 78", "+1 (555) 123-4567", "(555) 123-4567", "+44.20.7946.0958", "0612345678", "+1", "12 (3) items",
  JWT, `token ${JWT} was refused`, `https://shop.example/in#${JWT}`, "eyJ is no token",
  "/reset?token=abc123&page=2", "/in?access_token=abc#id_token=def", "/in?newPassword=abc&tokens=3", "/in?new%50assword=abc",
  "nothing to see", "", "é", "2026-12-29T21:02:56.495Z", "in 12.5 ms",
];
test.each(SAME)("%s is masked as it was", (text) => {
  expect(masked({ text })).toEqual(evlog({ text }));
});

test.each([
  ["ghp_" + "x".repeat(36), "ghp_***"], ["github_pat_" + "x".repeat(26), "github_pat_***"], ["sk-ant-api03-" + "x".repeat(36), "sk-ant-***"], ["sk_live_" + "x".repeat(24), "sk_live_***"], ["xoxb-1234567890-abcdef", "xoxb-***"], ["AKIAIOSFODNN7EXAMPLE", "AKIA***"],
  ["redis://:hunter2@cache:6379", "redis://:***@cache:6379"], ["postgres://shop:p@ssword@db.shop.example/shop", "postgres://shop:***@db.shop.example/shop"], ["http://localhost:3000?mail=a", "http://localhost:3000?mail=a"],
  ["-----BEGIN RSA PRIVATE KEY-----\nMIIE\nabc\n-----END RSA PRIVATE KEY----- after", "-----BEGIN RSA PRIVATE KEY-----*** after"], ["-----BEGIN PRIVATE KEY-----\nMIIE cut", "-----BEGIN PRIVATE KEY-----***"],
])("%s, which evlog left as it was unless it was asked, is masked too", (text, is) => {
  expect(hideInText(text)).toBe(is);
  expect(evlog({ text }, all).text).toBe(is);
});
test.each(["npm_config_registry is set", "sk-learn-something", "ASIAN MARKETPLACE", "http://localhost:5173/a@b", "tokens=3", "a_b-c", "https://shop.example/@ada"])("%s is no secret", (text) => {
  expect(hideInText(text)).toBe(text);
});

test("more than before: a card after another number, a name with an accent, a long IBAN, a token in an address inside another", () => {
  expect(hideInText("order 1234 4242 4242 4242 4242")).toBe("order 1234 ****4242");
  expect(hideInText("à rené@bücher.example")).toBe("à r***@***.example");
  expect(hideInText("eyJhbGciOiJub25lIn0..")).toBe("eyJ***.***");
  expect(masked({ text: "/a?next=/b?token=abc" }).text).toBe("/a?next=/b?token=[REDACTED]");
  expect(hideInText("MT84MALT011000012345MTLCAST001S")).toBe("MT84****01S");
});

test.each([
  ["/orders/ada%40shop.example", "/orders/a***%40***.example"], ["/reset?email=ines.moreau%2Bshop%40mail.shop.example&page=2", "/reset?email=i***%40***.example&page=2"],
  ["next=%2Freset%3Femail%3Dines%2540shop.example%26page%3D2", "next=%2Freset%3Femail%3Di***%2540***.example%26page%3D2"], ["to=%22ines%40m%C3%BCller.example%22", "to=%22i***%40***.example%22"],
  ["email=%C3%A9lodie%40shop.example", "email=***%40***.example"], ["width=50%40height", "width=50%40height"], ["/users/%40ada", "/users/%40ada"], ["/@ada/%40shop.example", "/@ada/%40shop.example"],
])("%s: an e-mail in an address, where its @ is written %%40", (text, is) => {
  expect(hideInText(text)).toBe(is);
});

test("a field that is a secret by its name, whatever it holds, and what an error writes of one", () => {
  const event = {
    password: "door", newPasswd: 4821, client_secret: { a: 1 }, accessToken: ["x"], totalTokens: 3, hasPassword: true, token: null,
    traceId: "1234567890123452", spanId: "4242424242424242", other: "4242424242424242",
    error: { name: "Error", message: 'refused: password=hunter2 user=ada token = "a b" and "secret": "x\\"y" at url=/in?token=abc', stack: "Error: password='it is' x\n    at run (/a.js:1:2)" },
    list: [{ token: "x", who: "ada@shop.example" }],
  };
  expect(masked(event)).toEqual(evlog(event));
  expect(JSON.stringify(masked(event))).not.toMatch(/hunter2|a b|it is|door|ada@/);
});

/** Each secret, in the middle of anything. */
const SECRETS = ["4242424242424242", "4242 4242 4242 4242", "ada.byron@shop.example", "Bearer abcdefghijklmnop0123456789", "FR7630006000011234567890189", "203.0.113.42", "+33 6 12 34 56 78", JWT];
const AROUND = ["", " ", ",", ";", ":", "(", ")", "[", "\"", "'", "\n", "/", "=", "?a=", "&token=", "#", "<", ">", "x", "é", "9", "-", "_", ".", "+", "@", "id ", "eyJ", "Bearer "];
test("what evlog hides of a secret in the middle of a text, ours hides", () => {
  for (const secret of SECRETS) for (const left of AROUND) for (const right of AROUND) for (const more of ["", " and 4242424242424242 for b@c.io"]) {
    const text = `${left}${secret}${right}${more}`;
    const [ours, theirs] = [masked({ text }).text as string, evlog({ text }).text as string];
    if (!theirs.includes(secret) && ours.includes(secret)) throw new Error(`${JSON.stringify(text)}\nours: ${ours}\nevlog: ${theirs}`);
  }
});

test("the event of the app stays as it is, and what JSON cannot say is said", () => {
  const circle: Record<string, unknown> = { a: 1 };
  circle.self = circle;
  class Price { constructor(readonly amount: number) {} toJSON() { return { amount: this.amount, currency: "EUR" }; } }
  const event = { mail: "ada@shop.example", big: 7n, at: new Date(0), price: new Price(2), run: () => 1, circle, map: new Map([["a", 1n]]), set: new Set([1]), bytes: new Uint8Array(3), url: new URL("https://shop.example/a"), list: [undefined, () => 1], bad: { get it() { throw new Error("no"); } }, error: Object.assign(new RangeError("too far", { cause: new Error("no road") }), { code: "FAR" }) };
  const copy = masked(event);
  expect(event.mail).toBe("ada@shop.example");
  expect(copy).toEqual({ mail: "a***@***.example", big: "7", at: "1970-01-01T00:00:00.000Z", price: { amount: 2, currency: "EUR" }, circle: { a: 1, self: "[Circular]" }, map: { a: "1" }, set: [1], bytes: "3 bytes", url: "https://shop.example/a", list: [null, null], bad: {}, error: { name: "RangeError", message: "too far", code: "FAR", stack: expect.any(String), cause: { name: "Error", message: "no road", stack: expect.any(String) } } });
});

const LONG = 100_000;
const of = (part: string) => part.repeat(Math.ceil(LONG / part.length));
test.each(["a", "1", "4242 ", "eyJ-", "eyJ", "eyJa.", "a.", "@", "a@", "a@a.", "://", "a://b:", "a://b:c@", "+1 ", "(1", "AB12", "AB12 ", "1.1.", "?a=", "&a", "password=", "\"password\": \"", "password='\\", "sk-ant-", "Bearer ", "-----BEGIN PRIVATE KEY-----", "3f2504e0-4f89-41d3-9a0c-0305e82c3301 ", "4242424242424242 ", "\n", "\\"])("100 KB of %j are read in no time", (part) => {
  const text = of(part);
  const started = performance.now();
  masked({ error: { name: "Error", message: text, stack: text } });
  expect(performance.now() - started).toBeLessThan(500);
});

test("why a job failed is masked as its error is", () => {
  expect(masked({ taskOutcome: { type: "FAILED", code: "Error", reason: "refused: password=hunter2" } })).toEqual({ taskOutcome: { type: "FAILED", code: "Error", reason: "refused: password=[REDACTED]" } });
});

test("a secret in the words of an error is hidden however it is written", () => {
  const said = `refused { token: 'tk_one', "apiKey": "tk_two" } by {\\"password\\":\\"tk_three\\"} with Authorization: Basic tk_four, clientSecret: "tk_five"`;
  const { error, taskOutcome } = masked({ error: { name: "Error", message: said, stack: `Error: ${said}\n    at run (/a.js:1:2)` }, taskOutcome: { type: "SKIP", reason: said, code: "because password=tk_six" } }) as Record<string, Record<string, string>>;
  expect(JSON.stringify([error, taskOutcome])).not.toContain("tk_");
  expect(error!.stack).toContain("at run (/a.js:1:2)");
  expect((masked({ error: { name: "Error", message: "Invalid token: expired" } }).error as { message: string }).message).toBe("Invalid token: expired");
});
