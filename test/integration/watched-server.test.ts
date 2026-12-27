/** The dashboard "Server" on a real store: which of its forms is shown, what each panel says, and what an agent finds. The payloads have the shape the collector sends. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AskJson, type ManifestJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { catalog } from "../../server/api/catalog.ts";
import { type Actor } from "../../server/api/http.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { withShipped } from "../../server/definitions/shipped.ts";
import { type Origin } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { READS } from "../../server/mcp/catalogue/reads.ts";
import { call } from "../../server/mcp/gate.ts";
import { type Tool } from "../../server/mcp/tool.ts";
import { describeTool } from "../../server/mcp/tools/describe.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Date.now() - 5_000;
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const nothing = { dashboards: {}, signals: {} } as unknown as ManifestJson;

type Point = [value: number, about?: Record<string, string>];
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, value]) => ({ key, value: { stringValue: value } }));
const metric = (at: number, name: string, unit: string, points: Point[], adds = false) => {
  const all = { dataPoints: points.map(([asDouble, about = {}]) => ({ timeUnixNano: `${at}000000`, asDouble, attributes: kv(about) })) };
  return { name, unit, ...(adds ? { sum: { ...all, aggregationTemporality: 2, isMonotonic: true } } : { gauge: all }) };
};
/** `asIs`: a collector with the settings it comes with, which tells each core and each state from 0 to 1. */
function send(origin: Origin, machine: string, { asIs = false, containers = [], environment = "PRD" }: { asIs?: boolean; containers?: string[]; environment?: string } = {}) {
  for (let ago = 10; ago >= 0; ago--) {
    const at = NOW - ago * MINUTE;
    const about = (more: Record<string, string> = {}) => ({ attributes: kv({ "service.name": "server", "host.name": machine, ...more }) });
    const level = (value: number): [number, string] => (asIs ? [value / 100, "1"] : [value, "%"]);
    const one = (name: string, value: number, words: Record<string, string> = {}) => { const [said, unit] = level(value); return metric(at, name, unit, [[said, words]]); };
    const cores: Point[] = ["cpu0", "cpu1"].flatMap((cpu, i): Point[] => [[i ? 0.9 : 0.5, { cpu, state: "idle" }], [i ? 0.1 : 0.4, { cpu, state: "user" }], [i ? 0 : 0.1, { cpu, state: "system" }]]);
    accept("metrics", { resourceMetrics: [
      { resource: about(), scopeMetrics: [{ metrics: [
        asIs ? metric(at, "system.cpu.utilization", "1", cores) : one("system.cpu.utilization", 30),
        metric(at, "system.cpu.load_average.1m", "{thread}", [[0.4]]),
        asIs ? metric(at, "system.memory.utilization", "1", [[0.6, { state: "used" }], [0.3, { state: "free" }]]) : one("system.memory.utilization", 60, { state: "used" }),
        one("system.filesystem.utilization", 100, { mountpoint: "/" }), one("system.filesystem.utilization", 20, { mountpoint: "/data" }),
        metric(at, "system.network.io", "By", [[(10 - ago) * 1_048_576, { direction: "receive" }], [(10 - ago) * 2_097_152, { direction: "transmit" }]], true),
      ] }] },
      ...containers.map((name, i) => ({ resource: about({ "container.name": name }), scopeMetrics: [{ metrics: [
        metric(at, "container.cpu.utilization", "%", [[150 / (i + 1)]]), metric(at, "container.memory.usage.total", "By", [[(i + 1) * 104_857_600]]), metric(at, "container.memory.percent", "%", [[50 + i]]),
        // The last one starts again and again: each reading finds it young.
        metric(at, "container.uptime", "s", [[i && i === containers.length - 1 ? 12 : 90_000 - ago * 60]]),
      ] }] })),
    ] }, { ...origin, environment });
  }
}

const inside = <T>(project: string, run: () => T) => reading({ project: { id: project, dataKey: project }, environments: null, people: "shown" }, run);
const origin = (id: string): Origin => ({ project: { id: addProject(id), dataKey: id } });
/** What each panel says, by its title. */
async function shown(project: string, env = "PRD") {
  const { dashboards, signals } = await withShipped(project, nothing);
  const rows = (dashboards.server?.show ?? []) as { row: { title: string; ask: AskJson }[] }[];
  return Object.fromEntries(await Promise.all(rows.flatMap(({ row }) => row).map(async ({ title, ask }) => {
    const bounds = inside(project, () => boundsOf(project, { env, from: NOW - 10.5 * MINUTE, to: NOW + 1000 }, by));
    const told = await inside(project, () => answer(ask, { ...bounds, vocabulary: { ...bounds.vocabulary, signals: { ...bounds.vocabulary.signals, ...signals } } }));
    if (told.state !== "measured") return [title, told.state === "failed" ? told.problem.says : told.because];
    const { data } = told;
    const round = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);
    return [title, data.shape === "one" ? round(data.value) : data.shape === "groups" ? data.groups.map((one) => [...Object.values(one.by), round(one.value)].join(" ")) : data.shape === "time" ? data.series.map((one) => Object.values(one.by).join(" ")) : data.shape];
  })));
}

describe.skipIf(!CH)("the dashboard of a server", () => {
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    send(origin("alone"), "web-01");
    // An agent asks in the project of its key, here the first one.
    send({ project: { id: "default", dataKey: "" } }, "web-01", { containers: ["postgres", "worker-9zi7tk-y5pk4k"] });
    send(origin("docker"), "web-01", { containers: ["postgres", "worker-9zi7tk-y5pk4k"] });
    send(origin("many"), "web-01", { containers: ["postgres"] });
    send(origin("many"), "web-02", { containers: ["postgres"] });
    send(origin("apart"), "web-01");
    send(origin("apart"), "web-02", { environment: "STG" });
    send(origin("as-is"), "web-01", { asIs: true });
    origin("without");
    await flushAll();
  }, 60_000);
  afterAll(() => exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }));

  test("one server without Docker: its figures, its disks and its network, and nothing on containers", async () => {
    const said = await shown("alone");
    expect(Object.keys(said)).toEqual(["CPU now", "Memory used", "Fullest disk", "Load per core", "CPU", "Memory", "Disks", "Network"]);
    expect(said).toMatchObject({ "CPU now": 30, "Memory used": 60, "Fullest disk": 100, "Load per core": 0.4, CPU: [""], Disks: ["/", "/data"] });
    expect(said.Network).toEqual(["transmit", "receive"]);
  });

  test("a collector with its own settings says the same", async () => {
    expect(await shown("as-is")).toMatchObject({ "CPU now": 50, "Memory used": 60, "Fullest disk": 100 });
  });

  test("with containers: the busiest, the largest, the closest to its limit, and one that starts again and again", async () => {
    expect(await shown("docker")).toMatchObject({
      "CPU by container": ["postgres", "worker-9zi7tk-y5pk4k"],
      "Busiest containers": ["postgres 150", "worker-9zi7tk-y5pk4k 75"], "Largest containers": ["worker-9zi7tk-y5pk4k 200", "postgres 100"],
      "Closest to limit": ["worker-9zi7tk-y5pk4k 51", "postgres 50"], "Container starts": ["worker-9zi7tk-y5pk4k 11"],
    });
  });

  test("two servers: each has its line and its own postgres", async () => {
    const said = await shown("many");
    expect(said).toMatchObject({ CPU: ["web-01", "web-02"], "Network in": ["web-01", "web-02"], "Network out": ["web-01", "web-02"] });
    expect(said["Busiest containers"]).toEqual(["postgres web-01 150", "postgres web-02 150"]);
    expect(said["Fullest disks"]).toEqual(["/ web-01 100", "/ web-02 100", "/data web-01 20", "/data web-02 20"]);
  });

  test("a server of production and one of staging are not two servers, and no server is no dashboard", async () => {
    expect((await shown("apart")).CPU).toEqual([""]);
    expect(await shown("without")).toEqual({});
  });

  test("an agent finds them by the words of the screens, and by the names they were sent under", async () => {
    const found = async (q: string) => (await inside("docker", () => catalog("PRD", { q }))).things.map(({ key, label }) => `${key} ${label}`);
    expect(await found("disk use")).toEqual(["gauge:system.filesystem.utilization Disk use"]);
    expect(await found("machine memory")).toEqual(["gauge:system.memory.utilization Machine memory use"]);
    expect(await found("container.memory")).toEqual(expect.arrayContaining(["gauge:container.memory.usage.total Container memory", "gauge:container.memory.percent Container memory, of its limit"]));
    // What it is sent with, and the tool that splits by it.
    const run = async (tool: Tool, args: object) => JSON.parse((await reading("everything", () => call(tool, { environment: "PRD", ...args }, by))).text) as { data: unknown; vigie: { notes?: string[]; next?: string } };
    expect((await run(describeTool as Tool, { words: "container memory limit" })).data).toEqual([expect.stringContaining('gauge:container.memory.percent "Container memory, of its limit"')]);
    const { vigie } = await run(describeTool as Tool, { table: "gauge:container.memory.percent" });
    expect(vigie.notes).toEqual(["Sent with: container.name, service.instance.id."]);
    expect(vigie.next).toContain("metrics.read");
    expect((await run(READS.find(({ name }) => name === "metrics.read") as Tool, { name: "container.memory.percent", by: "container.name" })).data).toMatchObject([{ series: "worker-9zi7tk-y5pk4k", latest: 51 }, { series: "postgres", latest: 50 }]);
  });
});
