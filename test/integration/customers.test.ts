import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { customerCalls, customerFile, customerStory } from "../../server/api/customer.ts";
import { customerList } from "../../server/api/customers.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** One hotel: somebody of theirs on the site, a program of theirs with a key, and a browser that only says who the person was. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const now = Date.now();
const scope = { env: "PRD", from: now - 60 * MINUTE, to: now };
const HOTEL = { "workspace.accountId": "acc_hotel" };

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const people = [{ id: "ada", name: "Ada Moreau", accountId: "acc_hotel", accountName: "Hotel Moreau", email: "ada@moreau.example" }];
  registry.identities.unshift({ people: async () => people, accounts: async () => [{ id: "acc_hotel", name: "Hotel Moreau", email: "desk@moreau.example", plan: "Business", worth: { label: "Spent", value: 90, currency: "EUR", note: "2 orders" } }] } as never);
  const map = (of: Record<string, string>) => `map(${Object.entries(of).flat().map((each) => `'${each}'`).join(", ")})`;
  const event = (ago: number, level: string, body: string, of: Record<string, string>, trace = "") => `('', 'PRD', fromUnixTimestamp64Milli(toInt64(${now - ago * MINUTE})), generateUUIDv4(), '${trace}', 'api', '${level}', '${body}', ${map(of)})`;
  const asked = { method: "GET", "route.pattern": "/orders", status: "200", durationMs: "12" };
  const job = { ...HOTEL, "task.id": "tsk_1", "task.kind": "receipts.email", "task.key": "order:7" };
  await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, TraceId, ServiceName, SeverityText, Body, LogAttributes) VALUES ${[
    event(40, "info", "GET /orders", { ...asked, ...HOTEL, "user.id": "ada", "userAgent.browser.name": "Firefox", "userAgent.os.name": "Linux" }),
    event(37, "info", "GET /orders", { ...asked, ...HOTEL, "user.id": "ada", "userAgent.browser.name": "Firefox", "userAgent.os.name": "Linux" }),
    event(1, "info", "GET /orders", { ...asked, ...HOTEL, "user.id": "ada", "apiKey.id": "key_1" }),
    event(36, "error", "The price is missing", { "user.id": "ada", "error.name": "TypeError", "error.message": "The price is missing" }),
    event(30, "info", "GET /orders", { ...asked, "user.id": "bo" }),
    event(20, "warn", "receipts.email failed", { ...job, outcome: "failed", "task.attempt": "1" }),
    event(18, "info", "receipts.email", { ...job, outcome: "succeeded", "task.attempt": "2" }),
    // Cleo is in no table of the application: only what they did under their account tells where they belong.
    event(100, "info", "GET /orders", { ...asked, "workspace.accountId": "acc_inn", "user.id": "cleo" }),
    event(50, "error", "GET /orders", { ...asked, status: "500", "user.id": "cleo", "error.name": "TypeError", "error.message": "No room left" }, "b".repeat(32)),
    event(50, "error", "No room left", { "user.id": "cleo", "error.name": "TypeError", "error.message": "No room left" }, "b".repeat(32)),
  ].join(", ")}`);
}, 60_000);
afterAll(async () => {
  registry.identities.shift();
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("customers", () => {
  test("an account is one line, with what only named a person of theirs", async () => {
    const list = await customerList(scope);
    expect(list.rows.map(({ id, of, name, requests }) => [id, of, name, requests])).toEqual([["bo", "people", "bo", 1], ["acc_hotel", "accounts", "Hotel Moreau", 3], ["acc_inn", "accounts", "acc_inn", 1]]);
    expect(list.rows[1]!.trouble).toMatchObject({ kind: "service", says: "The price is missing", waits: false, times: 1 });
    expect(list.counts).toEqual({ all: 3, trouble: 2, here: 0 });
  });

  test("a request that failed and wrote why is one error, of the account the person was seen with", async () => {
    const inn = (await customerList({ ...scope, q: "acc_inn" })).rows;
    expect(inn.map(({ id, of, trouble }) => [id, of, trouble?.says, trouble?.kind === "service" && trouble.times])).toEqual([["acc_inn", "accounts", "No room left", 1]]);
    expect((await customerFile({ ...scope, of: "accounts", id: "acc_inn" })).errors).toBe(1);
    expect((await customerFile({ ...scope, of: "people", id: "cleo" })).account?.id).toBe("acc_inn");
  });

  test("a program with a key is not somebody on the site", async () => {
    const hotel = (await customerList(scope)).rows.find(({ id }) => id === "acc_hotel");
    expect(hotel!.isHere).toBe(false);
    // It asked for something all the same.
    expect(hotel!.visits).toHaveLength(2);
    // Until the end of the minute they were last there in.
    expect(Math.ceil((now - hotel!.visits[0]![1]) / MINUTE)).toBe(37);
  });

  test("is found by a name, an e-mail and a person", async () => {
    for (const q of ["moreau", "desk@moreau", "ada"]) expect((await customerList({ ...scope, q })).rows.map(({ id }) => id), q).toEqual(["acc_hotel"]);
    expect((await customerList({ ...scope, q: "nobody" })).rows).toEqual([]);
    expect((await customerList({ ...scope, only: "trouble" })).rows.map(({ id }) => id)).toEqual(["acc_hotel", "acc_inn"]);
    expect((await customerList({ ...scope, plan: "Business" })).counts.all).toBe(1);
  });

  test("one of them: who, with what, with which key, and what went wrong", async () => {
    const file = await customerFile({ ...scope, of: "accounts", id: "acc_hotel" });
    expect(file).toMatchObject({ name: "Hotel Moreau", plan: "Business", requests: 3, errors: 1, isHere: false, people: [{ id: "ada", name: "Ada Moreau" }], keys: [{ key: "key_1", calls: 1, refused: 0 }] });
    expect(file).toMatchObject({ comes: [{ name: "Linux", n: 2 }, { name: "API key", n: 1 }], calls: { writes: 0, reads: 3, refused: 0 }, asks: [{ name: "Orders", n: 3 }] });
    expect(file.hours.reduce((sum, { n }) => sum + n, 0)).toBe(3);
    expect((await customerCalls({ ...scope, of: "accounts", id: "acc_hotel", which: "reads" })).map(({ route, times }) => [route, times])).toEqual([["/orders", 3]]);
    const ada = await customerFile({ ...scope, of: "people", id: "ada" });
    expect(ada).toMatchObject({ name: "Ada Moreau", account: { id: "acc_hotel", name: "Hotel Moreau" }, email: "ada@moreau.example", errors: 1 });
    await expect(customerFile({ ...scope, of: "accounts", id: "acc_none" })).rejects.toThrow("Nobody by this id");
  });

  test("their story: a job is one line however often it was tried, and a visit is one too", async () => {
    const { rows, more } = await customerStory({ ...scope, of: "accounts", id: "acc_hotel" });
    expect(more).toBe(false);
    expect(rows.map(({ kind, says, note, end, bad }) => [kind, says, note, end, bad])).toEqual([
      ["service", "GET /orders", "", "Worked", false],
      ["mail", "receipts.email", "7", "Worked", false],
      ["service", "The price is missing", "", "Failed", true],
      ["service", "GET /orders", "", "Worked", false],
      ["service", "GET /orders", "", "Worked", false],
      ["person", "On the site", "Firefox, Linux", "", false],
    ]);
    expect((await customerStory({ ...scope, of: "accounts", id: "acc_hotel", only: "trouble" })).rows.map(({ says }) => says)).toEqual(["The price is missing"]);
  });
});
