import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Doer } from "../../server/access/types.ts";
import { type Actor } from "../../server/api/http.ts";
import { projectsPage } from "../../server/api/projects-page.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

const NOW = Date.now();
const MINUTE = 60_000;
const ada: Actor = { ...(owner as Doer), id: "ada", through: "app" };
const row = (Project: string, ago: number, ServiceName = "api") => ({ Timestamp: new Date(NOW - ago * MINUTE).toISOString(), Project, Environment: "PRD", ServiceName });
const write = (table: string, rows: object[]) => insert(table, rows.map((each) => JSON.stringify(each)).join("\n"));

describe.skipIf(!process.env.CLICKHOUSE_URL)("what each environment of a project sent in the last day", () => {
  beforeAll(async () => {
    await migrate();
    await startAccounts();
    addProject("warehouse");
    // The last one is older than a day.
    await write("logs", [row("", 5), row("", 6), row("", 100, "worker"), row("", 25 * 60), row("warehouse", 5)]);
    await write("spans", [row("", 7), row("", 23 * 60 + 50)]);
  }, 60_000);
  afterAll(async () => void (await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false })));

  test("by half hour, logs and steps together, and the half hours make the day", async () => {
    const { projects } = await projectsPage(ada, NOW);
    expect(projects.map(({ connected }) => connected)).toEqual([0, 0]);
    const [here, warehouse] = projects.map(({ environments }) => environments.find(({ key }) => key === "PRD")!);
    expect(here).toMatchObject({ day: 5, services: 2 });
    expect(here!.steps).toHaveLength(48);
    expect(here!.steps.flatMap((n, step) => (n ? [[step, n]] : []))).toEqual([[0, 1], [44, 1], [47, 3]]);
    expect(Math.abs(here!.last - (NOW - 5 * MINUTE))).toBeLessThan(1000);
    expect(warehouse!.steps.at(-1)).toBe(1);
  });
});
