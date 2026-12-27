import { afterAll, expect, setSystemTime, test } from "bun:test";

let asked = 0;
const store = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    if ((await request.text()).includes("trace_index")) asked++;
    return new Response("Code: 159. DB::Exception: Timeout exceeded: elapsed 5158 ms, maximum: 5000 ms. (TIMEOUT_EXCEEDED)", { status: 500 });
  },
});
process.env.CLICKHOUSE_URL = store.url.origin;
const { firstEvent } = await import("../../server/api/first-event.ts");
afterAll(async () => { setSystemTime(); await store.stop(true); });

test("a store that is too busy to say it is not asked again by every page", async () => {
  const project = { id: "default", dataKey: "" };
  const now = Date.now();
  for (const later of [0, 6_000, 12_000, 40_000]) {
    setSystemTime(now + later);
    expect(await firstEvent(project, "PRD")).toBeNull();
  }
  expect(asked).toBe(1);
  setSystemTime(now + 70_000);
  await firstEvent(project, "PRD");
  expect(asked).toBe(2);
});
