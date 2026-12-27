/** What Vigie does with an answer it did not hope for, in everything that sends: only the key stops it, and nothing it holds is thrown into the app. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { open as openServer, sender } from "../../packages/web/src/server/send.ts";
import { ask, openSender } from "../../packages/web/src/page/send.ts";
import { count, counter, vigie as defines } from "../../sdk/index.ts";
import { saw, shared } from "../../sdk/runtime.ts";
import { vigieSpans } from "../../sdk/spans.ts";
import { start, type Started } from "../../sdk/start.ts";

let got: string[];
let answers: number[];
let most: number;
let posts: number;
let server: Bun.Server<undefined>;
let sends: Started | undefined;
const warned = spyOn(console, "warn").mockImplementation(() => {});
const thrown: unknown[] = [];
const hear = (error: unknown) => void thrown.push(error);
beforeEach(() => {
  [got, answers, most, posts, thrown.length] = [[], [], Infinity, 0, 0];
  process.on("unhandledRejection", hear);
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const [{ pathname }, body] = [new URL(request.url), await request.text()];
    if (!pathname.endsWith("/v1/events")) return Response.json({});
    posts++;
    // The page and the SDK send a list, and a server one line for each.
    const said = (body.startsWith("[") ? JSON.parse(body) : body.split("\n").map((line) => JSON.parse(line))) as { operation?: string; message?: string }[];
    const status = answers.shift() ?? (said.length > most ? 413 : 200);
    if (status === 200) got.push(...said.map(({ operation, message }) => operation ?? message ?? ""));
    return Response.json({}, { status });
  } });
});
afterEach(async () => {
  sends?.stop();
  sends = undefined;
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("vigie.server")];
  shared().held.length = 0;
  await server.stop(true);
  process.off("unhandledRejection", hear);
});
const url = () => `http://127.0.0.1:${server.port}`;

test("the SDK: what is too large leaves in smaller parts, and what cannot be written is left out alone", async () => {
  sends = start({ service: "shop", url: url(), environment: "production" });
  most = 2;
  for (const name of ["a", "b", "c", "d", "e"]) saw(name, name === "c" ? { id: 7n } : {});
  await sends.flush();
  expect(got).toEqual(["a", "b", "d", "e"]);
  // Vigie cannot read this one. It is not sent again, and stands in the way of no other.
  answers = [400];
  saw("odd", {});
  await sends.flush();
  answers = [404];
  saw("later", {});
  await sends.flush();
  expect(got).not.toContain("later");
  await sends.flush();
  expect(got.slice(4)).toEqual(["later"]);
  expect(thrown).toEqual([]);
});

test("the server of a page: a proxy that has no Vigie for a moment loses nothing, and no value is thrown into a request", async () => {
  delete process.env.VIGIE_URL;
  openServer({ service: "web", url: url() } as never);
  const { send, flush } = sender()!;
  expect(() => send({ message: "odd", id: 7n })).not.toThrow();
  answers = [404];
  send({ message: "a" });
  await flush();
  most = 1;
  send({ message: "b" });
  for (let i = 0; i < 4; i++) await flush();
  expect(got.toSorted()).toEqual(["a", "b"]);
  // The key is what stops it.
  answers = [401];
  send({ message: "c" });
  await flush();
  const before = posts;
  send({ message: "d" });
  await flush();
  expect(posts).toBe(before);
});

test("a page: a value without a text takes no other along, and a 404 is asked again", async () => {
  expect(ask).toBe(globalThis.fetch);
  const waits: (() => void)[] = [];
  const timer = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => waits.push(run)) as never);
  try {
    const { send, flush } = openSender({ service: "web", url: url() } as never, () => true);
    const arrives = async (n: number) => { for (let i = 0; i < 200 && posts < n; i++) await Bun.sleep(5); await Bun.sleep(20); };
    answers = [404];
    send({ message: "a" });
    send({ message: "odd", id: 7n });
    expect(flush).not.toThrow();
    await arrives(1);
    expect(got).toEqual([]);
    waits.at(-1)!();
    await arrives(2);
    expect(got).toEqual(["a"]);
  } finally {
    timer.mockRestore();
  }
});
test("an app that says something all the time: what it counts leaves too, and nothing said meanwhile holds the turn", async () => {
  const paths: string[] = [];
  let said = 0;
  const busy = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    paths.push(new URL(request.url).pathname);
    if (paths.length > 200) return Response.json({}, { status: 401 });
    // One more while each of them is answered.
    if (paths.at(-1) === "/v1/events") saw(`during ${said++}`, {});
    return Response.json({});
  } });
  sends = start({ service: "shop", url: `http://127.0.0.1:${busy.port}`, environment: "production" });
  const shop = defines.events("shop", { clicks: counter({ n: count() }) });
  try {
    for (let turn = 0; turn < 3; turn++) {
      saw("sold", {});
      shop.clicks.add({ n: 1 });
      await sends.flush();
    }
  } finally {
    await busy.stop(true);
  }
  expect(paths.filter((path) => path === "/v1/events")).toHaveLength(3);
  expect(paths.filter((path) => path === "/v1/metrics")).toHaveLength(3);
});

test("the spans of an app beside another tool leave in turns too", async () => {
  let posts = 0;
  const one = { name: "GET", kind: 0, spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }), startTime: [1, 0], endTime: [1, 0], status: { code: 0 }, attributes: {}, events: [], links: [], resource: { attributes: {} } } as never;
  const busy = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch() {
    if (++posts < 200) vigie.onEnd(one);
    return Response.json({});
  } });
  const vigie = vigieSpans({ url: `http://127.0.0.1:${busy.port}` });
  vigie.onEnd(one);
  await vigie.forceFlush();
  expect(posts).toBe(1);
  await vigie.shutdown();
  await busy.stop(true);
});
warned.mockClear();
