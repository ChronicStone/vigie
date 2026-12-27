/** A page says more than a browser takes at once: 64 kB, in bytes and all together, in calls that may outlive it. */
import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";

const all = globalThis as Record<string, unknown>;
// Read as the SDK loads: this is what makes it a page.
const listeners: Record<string, () => void> = {};
Object.assign(all, { document: { visibilityState: "visible", querySelector: () => null }, addEventListener: (name: string, run: () => void) => void (listeners[name] = run) });
const { start } = await import("../../sdk/start.ts");
const { saw } = await import("../../sdk/runtime.ts");

const weigh = (text: string) => new TextEncoder().encode(text).length;
const LIMIT = 64 * 1024;
let got: string[] = [];
let largest = 0;
let under = 0;
/** The answer says 200, then the proxy that brought it closes. */
let breaks = false;
const take = (body: string) => {
  largest = Math.max(largest, weigh(body));
  got.push(...(JSON.parse(body) as { operation: string }[]).map(({ operation }) => operation));
};
/** As in Chrome: refused before it leaves when it is too much, together with those whose answer nobody has read yet. */
const asked = spyOn(globalThis, "fetch").mockImplementation((async (url: string, { body, keepalive }: { body: string; keepalive: boolean }) => {
  const size = weigh(body);
  if (keepalive && under + size > LIMIT) throw new TypeError("Failed to fetch");
  if (keepalive) under += size;
  await Bun.sleep(1);
  if (String(url).includes("/events")) take(body);
  const free = () => void (keepalive && (under -= size));
  return new Response(new ReadableStream({ pull(stream) { if (breaks) stream.error(new TypeError("terminated")); else stream.close(); free(); } }, { highWaterMark: 0 }));
}) as never);
// It keeps the `fetch` that is there as it loads.
const { openSender } = await import("../../packages/web/src/page/send.ts");
const beacons: number[] = [];
beforeEach(() => void ([got, largest, under] = [[], 0, 0]));
afterAll(() => {
  asked.mockRestore();
  for (const name of ["document", "addEventListener"]) delete all[name];
});

const page = start({ service: "web", url: "http://vigie.example" });
const say = (many: number, letters: string) => { for (let i = 0; i < many; i++) saw(`${i}`, { text: letters }); };
const names = (many: number) => Array.from({ length: many }, (_, i) => String(i));

test("more than a browser takes leaves in parts, in letters that weigh more than one byte too, and the next ones follow", async () => {
  say(180, "x".repeat(400));
  await page.flush();
  expect(got).toEqual(names(180));
  got = [];
  say(100, "\u6ce8\u6587".repeat(200));
  await page.flush();
  expect(got).toEqual(names(100));
  expect(largest).toBeLessThan(31_000);
  // One that is larger than all of it leaves by itself, in a call that ends with the page.
  got = [];
  say(1, "x".repeat(90_000));
  saw("after", {});
  await page.flush();
  expect(got).toEqual(["0", "after"]);
});

test("an answer that breaks after its 200 was taken: nothing is sent twice", async () => {
  breaks = true;
  say(3, "x");
  await page.flush();
  await page.flush();
  breaks = false;
  expect(got).toEqual(names(3));
});

test("what a page still holds as it is left goes in as many beacons as the browser keeps", () => {
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_: string, body: string) => {
    if (beacons.reduce((sum, size) => sum + size, weigh(body)) > LIMIT) return false;
    beacons.push(weigh(body));
    take(body);
    return true;
  } });
  say(110, "x".repeat(400));
  listeners.pagehide!();
  expect(got).toEqual(names(110));
  expect(beacons).toHaveLength(2);
});

test("the script of the Vite plugin counts bytes as well", async () => {
  const { send, flush } = openSender({ service: "web", url: "http://vigie.example" } as never, () => true);
  for (let i = 0; i < 60; i++) send({ operation: String(i), text: "\u6ce8\u6587".repeat(200) });
  flush();
  for (let i = 0; i < 100 && got.length < 60; i++) await Bun.sleep(5);
  expect(got.toSorted((a, b) => Number(a) - Number(b))).toEqual(names(60));
  // What was answered takes no room from what comes next.
  expect(under).toBe(0);
});
