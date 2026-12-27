import { beforeAll, describe, expect, test } from "bun:test";
import { can, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { asCaller } from "../../server/api/caller.ts";
import { customerFile } from "../../server/api/customer.ts";
import { customerList } from "../../server/api/customers.ts";
import { type Actor } from "../../server/api/http.ts";
import { registry } from "../../server/extensions/index.ts";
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
      accounts: async () => [{ id: "acc_1", name: "North Hotel", email: "owner@north.example", plan: "Pro" }],
    });
    await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, ServiceName, SeverityText, Body, LogAttributes) VALUES ('', 'PRD', now64(9) - 60, 'e1', 'api', 'info', 'GET /orders', map('kind', 'request', 'method', 'GET', 'route.pattern', '/orders', 'status', '200', 'durationMs', '12', 'user.id', 'user_81', 'workspace.accountId', 'acc_1'))`);
  }, 60_000);

  test("opened by its real id, says nothing to someone who sees aliases, not even that it exists", async () => {
    for (const [of, id] of [["accounts", "acc_1"], ["people", "user_81"]] as const) {
      expect(await open(viewer, of, id).then((file) => JSON.stringify(file), (error: Error) => error.message)).toEndWith("Nobody by this id was here in the last 30 days.");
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
});

test("the rows of the application say who people are, so reading them needs that right too", () => {
  const at = { project: "default" };
  expect(can(holds("telemetry:read", "app-data:read", "app-data:sql").access, "app-data:read", at)).toBe(false);
  expect(can(holds("telemetry:read", "app-data:read", "app-data:sql").access, "app-data:sql", at)).toBe(false);
  expect(can(holds("telemetry:read", "personal-data:read", "app-data:read").access, "app-data:read", at)).toBe(true);
});
