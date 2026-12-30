import { beforeAll, describe, expect, test } from "bun:test";
import { can, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { asCaller } from "../../server/api/caller.ts";
import { explore } from "../../server/api/explore.ts";
import { draw } from "../../server/boards/draw.ts";
import type { AskJson, ToldByJson } from "../../sdk/json/index.ts";
import { customerFile } from "../../server/api/customer.ts";
import { customerList } from "../../server/api/customers.ts";
import { type Actor } from "../../server/api/http.ts";
import { chartAsRows } from "../../server/mcp/charts.ts";
import { registry } from "../../server/extensions/index.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

/** The application's own database knows names, addresses and plans. Only someone who may see who people are gets them. */
const holds = (...permissions: ProjectPermission[]): Actor => ({ id: "tom", name: "Tom", through: "app", access: personAccess({ userId: "tom" }, [{ project: "default", environments: null, permissions: new Set(permissions) }]) });
const [viewer, support] = [holds("telemetry:read"), holds("telemetry:read", "personal-data:read")];
const now = Date.now();
const period = { env: "PRD", from: now - 3_600_000, to: now + 1000 };
const open = (who: Actor, of: "accounts" | "people", id: string) => asCaller(who, "default", () => customerFile({ ...period, of, id }));
const SAYS_WHO = /North|Lea|@|Pro|acc_1|user_81/;

describe.skipIf(!process.env.CLICKHOUSE_URL)("a customer's page", () => {
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    registry.identities.push({
      kind: "identity", name: "shop", file: "shop.ts",
      people: async () => [{ id: "user_81", name: "Lea Martin", email: "lea@north.example", accountId: "acc_1", accountName: "North Hotel" }],
      accounts: async () => [{ id: "acc_1", name: "North Hotel", email: "owner@north.example", plan: "Pro" }, ...["acc_7", "acc_3"].map((id) => ({ id, name: "Blue Door" }))],
    });
    await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, ServiceName, SeverityText, Body, LogAttributes) VALUES ('', 'PRD', now64(9) - 60, 'e1', 'api', 'info', 'GET /orders', map('kind', 'request', 'method', 'GET', 'route.pattern', '/orders', 'status', '200', 'durationMs', '12', 'user.id', 'user_81', 'workspace.accountId', 'acc_1'))`);
    const told: ToldByJson = { service: "api", release: "v1", around: { "workspace.accountId": {} }, definitions: [] };
    expect((await handleIngest(new Request("http://127.0.0.1:4318/v1/definitions", { method: "POST", body: JSON.stringify(told) })))?.status).toBe(200);
  }, 60_000);

  test("opened by its real id, says nothing to someone who sees aliases, not even that it exists", async () => {
    for (const [of, id] of [["accounts", "acc_1"], ["people", "user_81"]] as const) {
      expect(await open(viewer, of, id).then((file) => JSON.stringify(file), (error: Error) => error.message)).toEndWith("Nobody by this id was here in this period.");
      expect(await open(support, of, id)).toMatchObject({ name: of === "accounts" ? "North Hotel" : "Lea Martin", email: expect.stringContaining("@north.example") });
    }
  });

  test("opened from the list, shows the alias, and no name, address or plan", async () => {
    const { rows } = await asCaller(viewer, "default", () => customerList(period));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(SAYS_WHO);
    const file = await open(viewer, "accounts", rows[0]!.id);
    expect(file).toMatchObject({ name: rows[0]!.id, email: "", plan: "", worth: null });
    expect(file.name).toMatch(/^account-/);
    expect(JSON.stringify(file)).not.toMatch(SAYS_WHO);
    const person = await open(viewer, "people", file.people[0]!.id);
    expect(person).toMatchObject({ name: expect.stringMatching(/^person-/), email: "" });
    expect(JSON.stringify(person)).not.toMatch(SAYS_WHO);
  });

  test("on a dashboard and in Explore, a customer goes by a name for who may know it, and by an alias for the others", async () => {
    const ask: AskJson = { from: "all:requests", measure: "count", by: ["workspace.accountId"] };
    const says = (who: Actor) => asCaller(who, "default", async () => JSON.stringify([
      ...(await Promise.all((["top", "bars"] as const).map((as) => draw({ id: "x", title: "Busiest", as, ask }, period, who)))),
      (await explore({ ...period, ask }, who)).lines.map(({ label }) => label),
    ]));
    expect((await says(support)).match(/North Hotel/g)?.length).toBe(3);
    const alias = await says(viewer);
    expect(alias).not.toMatch(SAYS_WHO);
    expect(alias.match(/account-/g)!.length).toBeGreaterThanOrEqual(3);
  });

  test("two customers of one name are two, and each says its id", async () => {
    await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, ServiceName, SeverityText, Body, LogAttributes) SELECT '', 'PRD', now64(9) - 30, concat('b', toString(number)), 'api', 'error', 'GET /doors', map('kind', 'request', 'method', 'GET', 'route.pattern', '/doors', 'status', '500', 'durationMs', '12', 'workspace.accountId', if(number < 7, 'acc_7', 'acc_3')) FROM numbers(10)`);
    const ask: AskJson = { from: "all:requests", measure: "count", by: ["workspace.accountId"], where: [{ route: "/doors" }] };
    const both = { "Blue Door (acc_7)": 7, "Blue Door (acc_3)": 3 };
    const rowsAs = (as: "top" | "lines") => chartAsRows({ id: "x", title: "Busiest", as, ask }, period, support);
    const [top, lines, { lines: explored }] = await asCaller(support, "default", () => Promise.all([rowsAs("top"), rowsAs("lines"), explore({ ...period, ask }, support)]));
    expect(Object.assign({}, ...(top as { rows: object[] }).rows)).toEqual(both);
    const sums = (lines as { rows: Record<string, number>[] }).rows.reduce<Record<string, number>>((all, { at: _, ...row }) => { for (const [name, n] of Object.entries(row)) all[name] = (all[name] ?? 0) + (n ?? 0); return all; }, {});
    expect(sums).toEqual(both);
    expect(explored.map(({ label }) => label).toSorted()).toEqual(Object.keys(both).toSorted());
  });
});

test("the rows of the application say who people are, so reading them needs that right too", () => {
  const at = { project: "default" };
  expect(can(holds("telemetry:read", "app-data:read", "app-data:sql").access, "app-data:read", at)).toBe(false);
  expect(can(holds("telemetry:read", "app-data:read", "app-data:sql").access, "app-data:sql", at)).toBe(false);
  expect(can(holds("telemetry:read", "personal-data:read", "app-data:read").access, "app-data:read", at)).toBe(true);
});
