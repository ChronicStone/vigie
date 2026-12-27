/** A page with things that only the app can tell of, while the app is quick for one, slow for another, and refuses a third. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { entity, link, project, screen } from "../../server/builder/index.ts";
import { type CallJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Actor } from "../../server/api/http.ts";
import { type At, filled } from "../../server/definitions/show.ts";
import { keep } from "../../server/definitions/store.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const moment = { env: "PRD", from: now - 3_600_000, to: now };
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
let app: ReturnType<typeof Bun.serve>;

const order = entity("order", { of: {} as { id: string; total: number }, name: (one) => `Order ${one.id}`, facts: ["total"], load: async () => null });
const home = (only?: At) => reading("everything", () => filled(DEFAULT_PROJECT, { screen: "home", id: "home" }, moment, by, only));
const at = (i: number): At => ["screens", "home", i];

beforeAll(async () => {
  await startAccounts();
  if (!CH) return;
  await migrate();
  app = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { id } = ((await request.json()) as CallJson).input as { id: string };
      if (id === "slow") await Bun.sleep(6_000);
      return Response.json(id === "refused" ? { ok: false, says: "The orders are being moved." } : { ok: true, value: { id, total: 42 } });
    },
  });
  const { manifest } = collect([project("default", { app: { PRD: `http://127.0.0.1:${app.port}` } }), order, screen("home", () => [order.at("quick"), order.at("slow"), order.at("refused"), link("Runbook", "https://shop.example/runbook")])]);
  keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Lena", note: "" });
}, 60_000);
afterAll(async () => {
  await app?.stop(true);
  db.query("DELETE FROM definitions").run();
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a slow app", () => {
  test("holds nothing of the page: what needs it is asked for block by block", async () => {
    const before = performance.now();
    const blocks = await home();
    expect(performance.now() - before).toBeLessThan(1_500);
    expect(Object.keys(blocks)).toHaveLength(4);
    expect(blocks[JSON.stringify(at(0))]).toMatchObject({ entity: "order", id: "quick", asks: true });
    expect(blocks[JSON.stringify(at(3))]).toEqual({ link: "Runbook", to: "https://shop.example/runbook" });
  });
  test("each block has its own answer, and says why when it has none", async () => {
    const answers = [0, 1, 2].map((i) => home(at(i)).then((found) => Object.entries(found)));
    const quick = await Promise.race(answers);
    expect(quick).toEqual([[JSON.stringify(at(0)), expect.objectContaining({ name: "Order quick", facts: [expect.objectContaining({ label: "Total", value: 42 })] })]]);
    const [, slow, refused] = await Promise.all(answers);
    expect(slow).toEqual([[JSON.stringify(at(1)), expect.objectContaining({ id: "slow", problem: "Your app did not answer in 4 s." })]]);
    expect(refused).toEqual([[JSON.stringify(at(2)), expect.objectContaining({ id: "refused", problem: "Your app said: The orders are being moved." })]]);
  }, 15_000);
});
