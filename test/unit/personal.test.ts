import { describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { fields, identity, kindOfField, withAliases } from "../../server/access/personal.ts";
import { type Reading, readingOf } from "../../server/access/reading.ts";

const shop = { id: "default", dataKey: "" };
const depot = { id: "depot", dataKey: "depot" };
const aliased: Reading = { project: shop, environments: null };
const shown: Reading = { ...aliased, people: "shown" };

describe("a field about someone", () => {
  test.each([
    ["person", ["user.id", "enduser.id", "userId", "user_id"]],
    ["account", ["workspace.accountId", "account.id", "accountId"]],
    ["hidden", ["user.email", "customerEmail", "e-mail", "client.address", "http.client_ip", "phone", "firstName", "user.first_name", "customer.name", "name", "birthDate"]],
    [null, ["service.name", "task.name", "server.address", "host.ip", "product.name", "fileName", "route.pattern", "status", "description", "recipe", "db.user.id", "account.plan"]],
  ] as const)("%s", (kind, names) => {
    for (const name of names) expect(kindOfField(name), name).toBe(kind);
  });
});

describe("an alias", () => {
  test("is always the same, and another one in another project", () => {
    const alias = identity("person", "usr_1", "PRD", aliased);
    expect(alias).toMatch(/^person-[0-9a-f]{10}$/);
    expect(identity("person", "usr_1", "PRD", aliased)).toBe(alias);
    expect(identity("person", "usr_2", "PRD", aliased)).not.toBe(alias);
    expect(identity("person", "usr_1", "PRD", { ...aliased, project: depot })).not.toBe(alias);
    expect(identity("person", "", "PRD", aliased)).toBe("");
  });

  test("is only for those who may not see who people are, environment by environment", () => {
    const inTest: Reading = { ...aliased, people: new Set(["STG"]) };
    for (const [what, environment] of [[shown, "PRD"], ["everything", "PRD"], [inTest, "STG"]] as const) expect(identity("person", "usr_1", environment, what)).toBe("usr_1");
    expect(identity("person", "usr_1", "PRD", inTest)).toStartWith("person-");
  });

  test("goes in the place of a value, however deep it is", () => {
    const order: unknown = { total: 12, customer: { name: "Ada", email: "ada@x.example" }, lines: [{ name: "Chair", userId: 7 }], note: null };
    expect(fields(order, "PRD", shown)).toBe(order);
    expect(fields(order, "PRD", aliased)).toEqual({ total: 12, customer: { name: expect.stringMatching(/^hidden-/), email: expect.stringMatching(/^hidden-/) }, lines: [{ name: expect.stringMatching(/^hidden-/), userId: identity("person", "7", "PRD", aliased) }], note: null });
  });
});

describe("a query", () => {
  test("stays as it is for whoever may see people, and for Vigie's own work", () => {
    const sql = "SELECT UserId FROM logs";
    for (const what of [shown, "everything", "nothing"] as const) expect(withAliases(sql, what)).toBe(sql);
    expect(withAliases("SELECT count() FROM req_1m", aliased)).toBe("SELECT count() FROM req_1m");
  });

  test("reads each table with its people swapped, and keeps the name it is called by", () => {
    const sql = withAliases("SELECT 1 FROM logs WHERE x UNION ALL SELECT 1 FROM task_mirror FINAL UNION ALL SELECT 1 FROM spans AS s", aliased);
    expect(sql).toMatch(/FROM \(SELECT \* REPLACE \(.* FROM logs\) AS logs WHERE x/);
    expect(sql).toContain("FROM task_mirror FINAL) AS task_mirror");
    expect(sql).toContain("FROM spans) AS s");
  });

  test("reads a field that says nothing about anyone as it is stored, which is far faster", () => {
    const sql = withAliases("SELECT LogAttributes['why'], LogAttributes['user.email'] FROM logs", aliased);
    expect(sql).toStartWith("SELECT StoredLogAttributes['why'], LogAttributes['user.email'] FROM");
  });

  test("never reads anything about someone as it is stored, however it is written", () => {
    const names = ["why", "task.id", "user.id", "userId", "workspace.accountId", "user.email", "customer.name", "http.client_ip", "phone"];
    const shapes = (map: string, table: string, field: string) => [
      `SELECT ${field} FROM ${table}`,
      `SELECT ${field} FROM (SELECT ${map} FROM ${table})`,
      `WITH each AS (SELECT * FROM ${table}) SELECT ${field} FROM each`,
      `SELECT s.${field}, mapKeys(${map}) FROM ${table} AS s WHERE ${field} != ''`,
      `SELECT anyIf(${field}, 1) FROM (SELECT x.${map} FROM ${table} AS x) GROUP BY ${field}`,
    ];
    for (const [map, table] of [["LogAttributes", "logs"], ["SpanAttributes", "spans"], ["Attributes", "metrics_sum"]] as const) {
      for (const name of names) {
        for (const written of shapes(map, table, `${map}['${name}']`)) {
          const read = [...withAliases(written, aliased).matchAll(/Stored\w*Attributes(\['([^']+)'\])?/g)].filter(({ index, input }) => !input.slice(0, index).endsWith(" AS "));
          for (const [text, , field] of read) expect(field && kindOfField(field), `${text} in ${written}`).toBeNull();
        }
      }
    }
  });

  test("leaves the field alone when only the swapped map was handed over", () => {
    expect(withAliases("SELECT LogAttributes['why'] FROM (SELECT LogAttributes FROM logs)", aliased)).toStartWith("SELECT LogAttributes['why'] FROM (");
    expect(withAliases("SELECT LogAttributes['why'] FROM (SELECT l.LogAttributes FROM logs AS l)", aliased)).toStartWith("SELECT LogAttributes['why'] FROM (");
    // Another table's map says nothing about this one.
    expect(withAliases("SELECT LogAttributes['why'], (SELECT any(SpanAttributes) FROM spans) FROM logs", aliased)).toStartWith("SELECT StoredLogAttributes['why']");
  });
});

test("the right to see people holds where it was given", () => {
  const allow = (permission: Permission, environments: string[] | null) => ({ project: shop.id, environments: environments && new Set(environments), permissions: new Set([permission]) });
  const readingFor = (...allowances: ReturnType<typeof allow>[]) => readingOf(personAccess({ userId: "u" }, allowances), shop);
  expect(readingFor(allow("telemetry:read", null))).toMatchObject({ people: new Set() });
  expect(readingFor(allow("telemetry:read", null), allow("personal-data:read", ["STG"]))).toMatchObject({ people: new Set(["STG"]) });
  expect(readingFor(allow("telemetry:read", ["STG"]), allow("personal-data:read", ["STG"]))).toMatchObject({ people: "shown" });
  expect(readingFor(allow("telemetry:read", null), allow("personal-data:read", null))).toMatchObject({ people: "shown" });
});
