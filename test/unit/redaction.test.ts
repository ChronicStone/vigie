import { afterEach, expect, test } from "bun:test";
import { normalizeLogs, normalizeMetrics, normalizeTraces } from "../../server/ingest/normalize.ts";
import { enrich, registry } from "../../server/extensions/index.ts";
import { readModelCall } from "../../server/ingest/model-call.ts";
import { moveRedisStatement } from "../../server/ingest/pipeline.ts";
import { fillWhy } from "../../server/ingest/why.ts";
import { maskingOf, preview, type Recorded, redactValue, type RedactionRules } from "../../server/lib/redact.ts";
import { problemsOf } from "../../server/lib/redaction-check.ts";
import { db } from "../../server/state/db.ts";
import { folderRules, maskingFor, MaskingUnknown, saveRules, setFolderRules } from "../../server/state/redaction.ts";

const with_ = (rules: RedactionRules) => (key: string, value: string) => redactValue(key, value, maskingOf(rules), () => {});
const attributes = (map: Record<string, string>) => Object.entries(map).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const secret = "hunter2-hunter2";

afterEach(() => {
  setFolderRules([], []);
  saveRules("default", "settings", {});
  registry.enrichers = [];
});

test("secrets have many names, and ids of secrets are no secret", () => {
  for (const key of ["accessToken", "userPassword", "stripe.apiKey", "sessionCookie", "headers.x-api-key", "client_secret"]) expect(redactValue(key, secret), key).toBe("[REDACTED]");
  for (const key of ["tokenId", "token.id", "inputTokens", "maxTokens", "passwordless"]) expect(redactValue(key, "12345678"), key).toBe("12345678");
});

test("secrets are found in addresses, JSON, headers and commands", () => {
  const cases: [string, string][] = [
    ["GET /cb?token=abc123def&page=2", "GET /cb?token=[REDACTED]&page=2"],
    ["https://files.example/a?X-Amz-Signature=abcdef0123", "https://files.example/a?X-Amz-Signature=[REDACTED]"],
    ['{"token":"abc123def","id":7}', '{"token":"[REDACTED]","id":7}'],
    ['sent {\\"userPassword\\":\\"hunter22\\"}', 'sent {\\"userPassword\\":\\"[REDACTED]\\"}'],
    ['{"password":"hun\\"ter22","id":7}', '{"password":"[REDACTED]","id":7}'],
    ['cut {"password":"hunter', 'cut {"password":"[REDACTED]"'],
    ['{"password":123456}', '{"password":"[REDACTED]"}'],
    ["Cookie: sid=abcdef; theme=dark", "Cookie: [REDACTED]"],
    ["curl -u lea:hunter22 https://x.example", "curl -u lea:[REDACTED] https://x.example"],
  ];
  for (const [text, expected] of cases) expect(redactValue("body", text)).toBe(expected);
});

test("the error of a database client keeps its query and loses the values in it", () => {
  const cases: [string, string][] = [
    ["insert into `users` (`email`, `name`) values ('ines@example.com', 'Ines O''Hara - Moreau') - UNIQUE constraint failed: users.email", "insert into `users` (`email`, `name`) values (?, ?) - UNIQUE constraint failed: users.email"],
    ["select * from \"orders_2\" where \"id\" = 7781 and \"to\" = 'Lea' limit 1 - no such column: 'to'", "select * from \"orders_2\" where \"id\" = ? and \"to\" = ? limit ? - no such column: 'to'"],
    ["SqliteError: update `t` set `a` = 'x' - locked\n    at pay (/app/pay.ts:24:18)\n    at a - b", "SqliteError: update `t` set `a` = ? - locked\n    at pay (/app/pay.ts:24:18)\n    at a - b"],
    ['Failed query: insert into "users" values ($1, $2)\nparams: Ines,Moreau', 'Failed query: insert into "users" values ($1, $2)\nparams: [REDACTED]'],
  ];
  for (const [text, expected] of cases) expect(redactValue("error.message", text)).toBe(expected);
  for (const text of ["Update of order 42 - refused by 'Paynest'", "Select a size from 3 of them", 'Failed query: select 1\nparams: ']) expect(redactValue("error.message", text)).toBe(text);
  const long = `select ${"'a' from ".repeat(20_000)}`;
  const from = performance.now();
  redactValue("error.message", long);
  expect(performance.now() - from).toBeLessThan(500);
});

test("the other names a secret goes by, in a field and in a text", () => {
  const names = ["passwordConfirmation", "passwordHash", "newPasswordAgain", "passphrase", "access_key", "awsSecretAccessKey", "credentials", "otp", "otpCode", "OTPCode", "cvv", "card.cvc", "signature", "clientsecret", "userAPIKey", "refreshtoken", "refreshTokens", "headers.x-signature"];
  expect(names.filter((name) => redactValue(name, secret) !== "[REDACTED]")).toEqual([]);
  const texts = ['{"passwordConfirmation":"hunter22"}', '{"passwordHash":"hunter22"}', '{\\"newPasswordAgain\\":\\"hunter22\\"}', "passwordConfirmation=hunter22&a=1", '{"credentials":"hunter22"}', '{"cvv":"123"}', '{"cvc":123}', '{"otp":123456}', '{"otpCode":"123456"}', "clientsecret=hunter22"];
  expect(texts.filter((text) => /hunter22|123/.test(redactValue("body", text)))).toEqual([]);
  // What is said about a secret is not the secret.
  const about = ["passwordChangedAt", "tokenCount", "token_type", "tokenExpiresIn", "cookieStatus", "signature.status", "contract.signatureDate", "secretary"];
  expect(about.filter((name) => redactValue(name, "12345678") !== "12345678")).toEqual([]);
  const said = ["passwordChangedAt=20261225", '{"passwordChangedAt":"2026-12-25"}', "secretary: Maya", "passwordless: enabled", "tokenCount: 1200", "token:required, password:required, name:required", "password: missing"];
  expect(said.filter((text) => redactValue("body", text) !== text)).toEqual([]);
});

/** Made up, and long enough to be one. */
const token = "Zk9Qw7Lm3Xv5Rt2Bn8Hj4";
const held = (text: string) => redactValue("body", text).includes(token);

test("secrets as headers, cookies, addresses and other services write them", () => {
  const texts = [
    `Authorization: Token ${token}`, `authorization: ${token}`, `["host","x","authorization","${token}"]`, `[["x-api-key","${token}"]]`, `{"set-cookie":["sid=${token}; Path=/"]}`,
    `connect.sid=s%3A${token}`, `PHPSESSID=${token}`, `got JSESSIONID=${token} back`, `__Host-auth=${token}`,
    `postgres://app:p@ss${token}@db/app`, `postgres://app:p/ss${token}@db/app`, `/oauth/callback?code=${token}&page=2`, `token=${token}&a=1`, `next=%2Fcb%3Ftoken%3D${token}%26page%3D2`, `a=1&pass=${token}`,
    `https://hooks.slack.com/services/T01234567/B01234567/${token}`, `https://discord.com/api/webhooks/123456789012345678/${token}`, `https://api.telegram.org/bot123456789:AAF${token}abcdefghijkl/sendMessage`,
    ...["SG.abcdefghijklmnop.", "npm_abcdefghijklmno", "pypi-abcdefghijklmno", "hf_abcdefghijklmno", "xapp-1-A0-", "dop_v1_", "shpat_", "ya29.", "1//0g", "GOCSPX-", "re_", "lin_api_", "hvs.", "sntrys_", "dckr_pat_", "glsa_", "gsk_", "AGE-SECRET-KEY-1"].map((begins) => `used ${begins}${token} there`), `used re_9Abc12xY_${token} there`, `used re_9Abc12xY_${"q".repeat(24)} there`,
    `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${token}\n-----END PGP PRIVATE KEY BLOCK-----`, `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\n${token}\n-----END RSA PRIVATE KEY-----`,
    `cut eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0${token}`,
  ];
  expect(texts.filter(held)).toEqual([]);
});

test("secrets as code, configuration, commands and SQL write them", () => {
  const texts = [
    `{:password=>"${token}"}`, `["password" => "${token}"]`, `<password>${token}</password>`, `password: |\n  ${token}`, `password     =     ${token}`, `user[password]=${token}`, `user%5Bpassword%5D=${token}`,
    `mysql --password ${token}`, `cli --token "a ${token}"`, `AccountName=a;AccountKey=${token}==`, `{"passcode":"${token}"}`, `{"passwords":["a","${token}"]}`, `{"credentials":{"user":"a","value":"${token}"}}`,
    `ALTER ROLE app PASSWORD '${token}'`, `CREATE USER a IDENTIFIED BY '${token}'`, `SELECT 1 FROM session WHERE token = '${token}'`, `Key (token)=(${token}) already exists.`, `INSERT INTO users (email, password) VALUES ('a', '${token}')`, `dup key: { token: "${token}" }`,
  ];
  // Alone, and inside JSON that was quoted again and again.
  const quoted = (text: string) => JSON.stringify({ a: JSON.stringify({ b: [text] }) });
  expect([...texts, ...texts.map(quoted)].filter(held)).toEqual([]);
  // Two that were cut, one after the other.
  expect(held(JSON.stringify({ a: `{"password":"${token}`, b: `{"password":"${token}` }))).toBe(false);
  const names = ["jwt", "passcode", "apiKeys", "encryptionKey", "signingKey", "codeVerifier", "backupCodes", "recovery_codes", "verificationCode", "authHeader", "connect.sid"];
  expect(names.filter((name) => redactValue(name, token) !== "[REDACTED]")).toEqual([]);
  expect(redactValue("body", '{"e":"ines\\u0040example.com"}')).toBe('{"e":"i***\\u0040example.com"}');
});

test("words that only look like it stay as they are", () => {
  const texts = [
    "authorization: missing", "Authorization: required for this route", "token: missing", "unexpected token: identifier", "--password-file /run/x", "cli --token-count 1200", "pass=12 fail=3", "?code=404&page=2", "?code=out_of_stock",
    '["authorization","content-type","x-api-key","accept"]', "Key (id)=(42) already exists.", "insert into orders (id, total) values (1, 2)", "select * from users where token = $1", "redis://cache:6379/0", "https://shop.example:8080/a@b",
    "re_render_the_whole_component_tree", "re_index_products_v2_nightly", "accountKey=customer-12", "npm_lifecycle_event=build", '{"tokens":["Hello"," world"]}', '{"cookies":[]}', '{"secrets":3}', "primary_key=id", "foreign key: user_id", "session=abc", "sha256:9f2c7b1e4a5d6c7b8a9f0e1d2c3b4a59",
  ];
  expect(texts.filter((text) => redactValue("body", text) !== text)).toEqual([]);
  const names = ["sort_key", "auth.method", "jwt.alg", "session.id", "error.code", "apiKeysCount", "verification.status", "cache.key", "account_key", "accountKey"];
  expect(names.filter((name) => redactValue(name, "value-12345") !== "value-12345")).toEqual([]);
});

test("an e-mail inside an address, where its @ is written %40", () => {
  const cases: [string, string][] = [
    ["GET https://shop.example/reset?email=ines%40example.com", "GET https://shop.example/reset?email=i***%40example.com"],
    ["email=ines.moreau%2Bshop%40example.com&page=2", "email=i***%40example.com&page=2"],
    ["next=%2Freset%3Femail%3Dines%2540example.com%26page%3D2", "next=%2Freset%3Femail%3Di***%2540example.com%26page%3D2"],
    ["to=%22ines%40example.com%22", "to=%22i***%40example.com%22"],
    ["ines@müller.de", "i***@müller.de"],
    ["email=ines%40m%C3%BCller.de&a=1", "email=i***%40m%C3%BCller.de&a=1"],
  ];
  for (const [text, expected] of cases) expect(redactValue("url.query", text)).toBe(expected);
  // What was an address can still be read as one.
  for (const [text] of cases) expect(() => decodeURIComponent(decodeURIComponent(redactValue("url.query", text).replace(/^GET /, "")))).not.toThrow();
  for (const text of ["width=50%40height", "%40example.com", "GET /users/%40maya"]) expect(redactValue("url.query", text)).toBe(text);
});

test("a machine's fields keep addresses and lose secrets", () => {
  expect(redactValue("process.command_line", "node app.js --password=hunter22 --owner=ops@shop.example")).toBe("node app.js --password=[REDACTED] --owner=ops@shop.example");
});

test("cards: only real ones, also next to a date", () => {
  expect(redactValue("note", "4242 4242 4242 4242 12/27")).toBe("[CARD] 12/27");
  expect(redactValue("note", "378282246310005 or 5555-5555-5555-4444")).toBe("[CARD] or [CARD]");
  expect(redactValue("paid", "4242424242424242")).toBe("[CARD]");
  // An id made of digits alone is still an id, also beside a card.
  const id = "019a3000-0000-7000-8000-000000000001";
  expect(redactValue("url.path", `/v1/test-centers/${id}/groups`)).toBe(`/v1/test-centers/${id}/groups`);
  expect(redactValue("note", `${id} 4242 4242 4242 4242 ${id}`)).toBe(`${id} [CARD] ${id}`);
  // A trace, a span or a commit may hold the digits of a card too. A card of digits alone, or beside a word, stays one.
  for (const said of ["ab4242424242424242abcdefabcdefab", "4242424242424242abcdefabcdefabcd", "37828224631000ab", "c0ffee4242424242424242c0ffee4242424242ab"]) {
    expect(redactValue("page.clicks", JSON.stringify([{ traceId: said }]))).toBe(JSON.stringify([{ traceId: said }]));
    expect(redactValue("note", `00-${said}-b7ad6b7169203331-01 and 4242424242424242`)).toBe(`00-${said}-b7ad6b7169203331-01 and [CARD]`);
  }
  expect(redactValue("note", "card4242424242424242, x4242424242424242abcdefabcdefabcd")).toBe("card[CARD], x[CARD]abcdefabcdefabcd");
  for (const text of ["4242 4242 4242 4241", "ratio 0.4242424242424242"]) expect(redactValue("note", text)).toBe(text);
  const times = Array.from({ length: 1000 }, (_, i) => String(1_734_567_890_000 + i));
  expect(times.filter((time) => redactValue("note", time) !== time)).toEqual([]);
});

test("a long text is read once", () => {
  const started = performance.now();
  for (const text of [`${"a".repeat(400_000)} @`, "a@".repeat(200_000), "a%40".repeat(100_000), "%2525".repeat(80_000), "passwordA".repeat(40_000), '"token":'.repeat(50_000), "cookie: a".repeat(50_000), "password".repeat(50_000), "api_key".repeat(57_000), "Key (token".repeat(40_000), "postgres://a:".repeat(30_000), '"credentials":{'.repeat(26_000), "\\".repeat(400_000), "4".repeat(400_000), "4-".repeat(200_000), "insert into a (password".repeat(17_000), "authorization: a ".repeat(23_000)]) redactValue("body", text);
  expect(performance.now() - started).toBeLessThan(1_500);
});

test("a name rule covers what is under it, wherever JSON hides it", () => {
  const mask = with_({ attributes: ["customer.iban", "*.phone", "basket"] });
  expect([mask("customer.iban", "FR76 3000"), mask("customer.ibanCount", "2"), mask("order.phone", "0601020304"), mask("basket.items", "[1,2]")]).toEqual(["[REDACTED]", "2", "[REDACTED]", "[REDACTED]"]);
  expect(mask("payload", '{"customer": {"iban": "FR76 3000", "plan": "pro"}}')).toBe('{"customer":{"iban":"[REDACTED]","plan":"pro"}}');
  expect(mask("payload", JSON.stringify({ sent: JSON.stringify({ customer: { iban: "FR76" } }) }))).not.toContain("FR76");
  expect(mask("customer", '[{"iban":"FR76"}]')).toBe('[{"iban":"[REDACTED]"}]');
  expect(mask("payload", '{ "plan": "pro" }')).toBe('{ "plan": "pro" }');
  // Cut short, so it is no longer JSON: the last part of the name is enough.
  expect(mask("payload", '{"customer":{"iban":"FR76 3000')).toBe('{"customer":{"iban":"[REDACTED]"');
  expect(mask("payload", 'got {"basket":{"a":1,"b":"x"}} from')).toBe('got {"basket":"[REDACTED]"');
});

test("many stars in a name cost no more than one", () => {
  const mask = with_({ attributes: [`${"*a".repeat(30)}*b`, "*.card*holder*.name", "tax*"] });
  const started = performance.now();
  mask("a".repeat(50_000), "value");
  mask("body", `"${"a".repeat(50_000)}" and "more`);
  expect(performance.now() - started).toBeLessThan(500);
  expect([mask("x.cardHolder.name", "Lea"), mask("x.card.of.holder.1.name.first", "Lea"), mask("holder.card.name", "Lea"), mask("taxNumber.of", "12"), mask(`${"a".repeat(30)}b`, "Lea")]).toEqual(["[REDACTED]", "[REDACTED]", "Lea", "[REDACTED]", "[REDACTED]"]);
  expect(mask("body", 'cut {"taxNumber":"12 34')).toBe('cut {"taxNumber":"[REDACTED]"');
});

test("a path rule and an expression", () => {
  const mask = with_({ paths: ["/webhooks/*"], patterns: [{ source: "\\bCUST-\\d{6}\\b", flags: "" }] });
  expect(mask("path", "/webhooks/9f2c/events")).toBe("/webhooks/[REDACTED]/events");
  expect(mask("body", "paid by CUST-123456 and CUST-999999")).toBe("paid by [REDACTED] and [REDACTED]");
  // Across the edge of the pieces a long text is read in.
  for (const before of [3_580, 3_590, 4_085, 4_090, 4_096]) expect(mask("body", `${" ".repeat(before)}CUST-123456 ${"x ".repeat(4_000)}`), String(before)).not.toContain("CUST-");
});

test("folders, files and pages keep their names, also after a word that comes before secrets", () => {
  const folders = ["invitations", "reset-password", "verify-email", "magic-link", "password/reset", "receipts"];
  const files = ["services/receipts.client.ts", "index.ts", "controllers/invite_controller.ts:42:18", "InviteForm.vue", "0001_create_invites.sql", "1734567890_add_token.ts", "page.tsx", "emails/reset.mdx", "invite.test.ts", "send_mail.py:12", "lib/parse.go:88", "styles.module.css"];
  const roots = ["app/modules/", "/srv/app/src/", "file:///home/node/app/build/", "at handler (/app/", "./", "webpack:///src/"];
  const own = with_({ paths: ["receipts"] });
  const real = folders.flatMap((folder) => files.flatMap((file) => roots.map((root) => `${root}${folder}/${file}`)));
  expect(real.length).toBeGreaterThan(200);
  expect(real.filter((path) => own("stack", path) !== path)).toEqual([]);
  const pages = ["/reset-password/sent", "/verify-email/expired", "https://shop.example/invitations/new?from=home", "/invitations/list", "/magic-link/check-your-inbox"];
  expect(pages.filter((path) => redactValue("path", path) !== path)).toEqual([]);
  const secrets = ["/reset-password/9f2c7b1e", "/invitations/Zx81kPq0LmTt", "/verify-email/eyJhbGci", "/invitations/QmFzZTY0VG9rZW4", "https://shop.example/magic-link/a8Fk2-Qz_91/open", "/invitations/abc123def.json", "/receipts/lea", "/reset-password/kqzvwxjrtplmnbvcxzas"];
  expect(secrets.filter((path) => own("path", path) === path)).toEqual([]);
});

test("a rule that cannot work is refused before it is used", () => {
  const says = (rules: RedactionRules) => problemsOf(rules).map(({ says }) => says.split(".")[0]);
  expect(says({ attributes: ["*"] })).toEqual(["This would hide every field"]);
  expect(says({ patterns: [{ source: "(", flags: "" }] })[0]).toContain("Invalid regular expression");
  expect(says({ patterns: [{ source: "x*", flags: "" }] })[0]).toContain("empty text");
  const started = performance.now();
  for (const source of ["(a+)+$", "(\\w+\\s?)*!", "([a-z]+)*\\d", "(x|x)+y", "^(([a-z0-9])+.)+[A-Z]([a-z])+$", '"(?:\\\\.|[^"])*"!', "(?:\\u4e2d|\\u4e2d\\u6587|\\u6587)+!", "(?:<[^>]*>|<)+!"]) expect(says({ patterns: [{ source, flags: "" }] })[0], source).toContain("too long");
  expect(performance.now() - started).toBeLessThan(5_000);
  for (const source of ["\\bCUST-\\d{6}\\b", "FR\\d{2}(?: ?[0-9A-Z]{4}){5} ?[0-9A-Z]{3}", "(?:order|refund)-[a-z0-9]{8}", "\\b[A-Z]{2}\\d{9}\\b", '"iban":"[^"]{1,40}"', "<iban>[^<]{1,40}</iban>", "[\\w.-]{1,40}@corp"]) expect(problemsOf({ patterns: [{ source, flags: "i" }] }), source).toEqual([]);
});

test("every text of a payload is masked, and so are names and metrics", () => {
  const resource = { attributes: attributes({ "service.name": "shop", "process.command_line": `run --token=x --password=${secret}` }) };
  const all = [
    normalizeTraces({ resourceSpans: [{ resource, scopeSpans: [{ spans: [{ name: `GET /reset-password/${secret}`, startTimeUnixNano: "1", endTimeUnixNano: "2", status: { code: 2, message: `password=${secret}` }, attributes: attributes({ "url.full": `https://x.example?token=${secret}`, "seen.lea@shop.example": "1" }), events: [{ name: `password=${secret}`, attributes: attributes({ "exception.message": `secret: ${secret}` }) }] }] }] }] }),
    normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ body: { kvlistValue: { values: attributes({ password: secret }) } }, attributes: attributes({ userPassword: secret }) }] }] }] }),
    normalizeMetrics({ resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{ name: "m", gauge: { dataPoints: [{ asInt: 1, attributes: attributes({ apiKey: secret, who: "lea@shop.example" }) }] } }] }] }] }),
  ];
  expect(JSON.stringify(all)).not.toContain(secret);
  expect(JSON.stringify(all)).not.toContain("lea@");
  expect(JSON.stringify(all)).toContain("l***@shop.example");
});

test("each project has its own rules, and rules about names leave the text alone", () => {
  saveRules("other", "settings", { attributes: ["message"] });
  saveRules("other", "code", { attributes: ["plan"] });
  const log = { resourceLogs: [{ scopeLogs: [{ logRecords: [{ body: { stringValue: "hello there" }, attributes: attributes({ plan: "pro", message: "hello" }) }] }] }] };
  const of = (id: string) => normalizeLogs(log, { project: { id, dataKey: id } })[0];
  expect(of("other")).toMatchObject({ Body: "hello there", LogAttributes: { plan: "[REDACTED]", message: "[REDACTED]" } });
  expect(of("default")).toMatchObject({ LogAttributes: { plan: "pro", message: "hello" } });
});

test("what an enricher adds is masked too", () => {
  registry.enrichers = [{ kind: "enricher", name: "x", file: "x.ts", enrich: () => ({ owner: "lea@shop.example", apiKey: secret }) }];
  const row: Record<string, string> = { a: "1" };
  enrich(row, "logs", maskingFor("default"));
  expect(row).toEqual({ a: "1", owner: "l***@shop.example", apiKey: "[REDACTED]" });
});

test("a definitions file that breaks keeps the rules it had, also after a restart", () => {
  setFolderRules([{ file: "mask.ts", name: "Plate", keys: /plate/gi, paths: ["/s/*"], mask: "[PLATE]" }], []);
  const plate = () => redactValue("car.plate", "AB-123-CD", maskingFor("default"));
  expect(plate()).toBe("[PLATE]");
  expect(setFolderRules([], [{ file: "mask.ts", text: "export const x = defineRedactor({" }])).toEqual({ kept: ["mask.ts"], unread: [] });
  expect([plate(), redactValue("path", "/s/abc", maskingFor("default"))]).toEqual(["[PLATE]", "/s/[REDACTED]"]);
  expect(db.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'redaction.folder'").get()!.value).toContain("[PLATE]");
  // Deleting the file ends its rules.
  setFolderRules([], []);
  expect([plate(), folderRules().names]).toEqual(["AB-123-CD", []]);
});

test("rules nobody can read stop what comes in", () => {
  setFolderRules([], [{ file: "alerts.ts", text: "export const x = defineAlert({" }]);
  expect(() => maskingFor("default")).not.toThrow();
  setFolderRules([], [{ file: "mask.ts", text: "export const x = defineRedactor({" }]);
  expect(() => normalizeLogs({ resourceLogs: [] })).toThrow(MaskingUnknown);
  setFolderRules([], []);
  db.query("INSERT INTO settings (key, value) VALUES ('p9/redaction', '{oops') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  expect(() => maskingFor("p9")).toThrow(MaskingUnknown);
});

test("preview: what new rules change, field by field, and nothing else", () => {
  const events: Recorded[] = [
    { text: "paid by CUST-123456", attributes: { "customer.name": "Lea", plan: "pro", path: "/webhooks/9f2c" } },
    { text: "nothing here", attributes: { plan: "pro", password: "old and still there" } },
  ];
  const rules = maskingOf({ attributes: ["customer.name"], paths: ["/webhooks"], patterns: [{ source: "CUST-\\d{6}", flags: "" }] });
  expect(preview(events, rules)).toEqual([
    [
      { field: "message", before: "paid by CUST-123456", after: "paid by [REDACTED]", rules: ["pattern:CUST-\\d{6}"] },
      { field: "customer.name", before: "Lea", after: "[REDACTED]", rules: ["attribute:customer.name"] },
      { field: "path", before: "/webhooks/9f2c", after: "/webhooks/[REDACTED]", rules: ["path:/webhooks"] },
    ],
    [],
  ]);
});

test("a rule may name a field as the app wrote it or as Vigie keeps it", () => {
  const call = (rules: RedactionRules) => {
    const masking = maskingOf(rules);
    const sent = { "ai.operationId": "ai.generateText.doGenerate", "ai.model.id": "small-1", "ai.prompt": "Where is order 7781?", "ai.response.text": "At the depot", "ai.telemetry.metadata.userId": "user_81", "ai.telemetry.metadata.chatId": "chat_9" };
    const [row] = normalizeTraces({ resourceSpans: [{ scopeSpans: [{ spans: [{ name: "ai", attributes: attributes(sent) }] }] }] });
    readModelCall(row, masking);
    return row.SpanAttributes;
  };
  expect(call({})).toMatchObject({ "gen_ai.input.messages": "Where is order 7781?", "user.id": "user_81", "vigie.ai.conversation": "chat_9" });
  const names = ["gen_ai.input.messages", "gen_ai.output.messages", "user.id", "vigie.ai.conversation"];
  expect(call({ attributes: names })).toMatchObject(Object.fromEntries(names.map((name) => [name, "[REDACTED]"])));

  const redis = { "db.system": "redis", "db.statement": "GET session:lea" };
  moveRedisStatement(redis, maskingOf({ attributes: ["redis.command"] }));
  expect(redis).toEqual({ "db.system": "redis", "redis.command": "[REDACTED]" } as never);

  const line = { SeverityText: "error", LogAttributes: { "error.message": "Lea has no card" } as Record<string, string> };
  fillWhy(line, maskingOf({ attributes: ["why"] }));
  expect(line.LogAttributes.why).toBe("[REDACTED]");
});
