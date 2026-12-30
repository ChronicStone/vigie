import { afterAll, beforeEach, expect, test } from "bun:test";
import { createServer, request as call } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { once } from "node:events";
import { Glob } from "bun";
import express from "express";
import fastify from "fastify";
import { MOST_THROUGH_A_RELAY, RELEASED, SENT } from "../../sdk/paths.ts";
import type { openSender as OpenSender } from "../../packages/web/src/page/send.ts";
import { answeringNodeWith, ofPages, ofReleases, relay, type RelayOptions, relayReleases } from "../../sdk/relay.ts";

/** All that this file made it say, once for the process. */
const said: string[] = [];
const warn = console.warn;
console.warn = (text: string) => void said.push(text);

const PAGE = { origin: "https://shop.example", "content-type": "text/plain" };
const RELEASE = { authorization: "Bearer vd_a-key", "content-type": "application/json" };

/** What stands in for Vigie: it says what it got, and answers what it is told to. */
const got: { url: string; headers: Headers; body: string }[] = [];
let answer = () => new Response("{}", { status: 200 });
const vigie = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    got.push({ url: pathname + search, headers: request.headers, body: await request.text() });
    return answer();
  },
});
/** An app that has both, each at its own address, and answers 404 to the rest. */
const SITES = ["https://shop.example", "https://*.shop.example"];
type How = Partial<RelayOptions> & { releases?: boolean };
let pages: ReturnType<typeof answeringNodeWith>;
let releases: ReturnType<typeof answeringNodeWith> | undefined;
const use = ({ releases: has = true, ...more }: How = {}, inside?: Parameters<typeof ofPages>[1]) => {
  const all = { url: vigie.url.href, origins: SITES, ...more } as RelayOptions;
  pages = answeringNodeWith(ofPages(all, inside), () => ip);
  releases = has ? answeringNodeWith(ofReleases(all, inside), () => ip) : undefined;
};
let ip = "203.0.113.9";
const app = createServer((req, res) => {
  if (req.url!.startsWith("/telemetry/api/") && releases) return void releases(req, res);
  if (req.url!.startsWith("/telemetry")) return void pages(req, res);
  res.writeHead(404).end();
}).listen(0, "127.0.0.1");
await once(app, "listening");
const port = (app.address() as AddressInfo).port;
const post = (path: string, headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer> = "{}", method = "POST") => fetch(`http://127.0.0.1:${port}/telemetry${path}`, { method, headers, ...(method === "GET" ? {} : { body }) });

beforeEach(() => {
  got.length = 0;
  answer = () => new Response("{}", { status: 200 });
  ip = "203.0.113.9";
  use();
});
afterAll(async () => {
  console.warn = warn;
  app.closeAllConnections();
  app.close();
  await vigie.stop(true);
});

test("passes on what a page sends, with the address of its visitor and nothing else of theirs", async () => {
  const said = await post(`${SENT.events}?key=vb_page&sent=12&mail=ann@shop.example`, { ...PAGE, cookie: "session=SECRET", authorization: "Bearer SECRET", "x-forwarded-for": "10.9.9.9", referer: "https://shop.example/reset/SECRET" }, '[{"a":1}]');
  expect(said.status).toBe(200);
  expect(said.headers.get("access-control-allow-origin")).toBe(PAGE.origin);
  expect(said.headers.get("vary")).toBe("origin");
  expect(got).toHaveLength(1);
  const [{ url, headers, body }] = got as [(typeof got)[0]];
  expect(url).toBe("/v1/events?key=vb_page&sent=12");
  expect(body).toBe('[{"a":1}]');
  expect(headers.get("x-forwarded-for")).toBe("203.0.113.9");
  expect(headers.get("origin")).toBe(PAGE.origin);
  for (const none of ["cookie", "authorization", "referer", "traceparent"]) expect(headers.get(none), none).toBeNull();
  expect(JSON.stringify([...headers])).not.toContain("SECRET");
});

test("invents no address when the app knows none", async () => {
  ip = null as never;
  await post(SENT.events, { ...PAGE, "x-forwarded-for": "10.9.9.9" });
  expect(got[0]!.headers.get("x-forwarded-for")).toBeNull();
});

test("tells a page what Vigie said, and when to come back", async () => {
  answer = () => new Response(null, { status: 429, headers: { "retry-after": "30", "set-cookie": "a=b" } });
  const said = await post(SENT.events, PAGE);
  expect([said.status, said.headers.get("retry-after"), said.headers.get("access-control-expose-headers"), said.headers.get("set-cookie")]).toEqual([429, "30", "retry-after", null]);
  answer = () => new Response(null, { status: 401 });
  expect((await post(SENT.events, PAGE)).status).toBe(401);
});

test("answers what a browser asks before it sends", async () => {
  const [ours, theirs] = await Promise.all([PAGE.origin, "https://evil.example"].map((origin) => post(SENT.events, { origin }, "", "OPTIONS")));
  expect([ours!.status, ours!.headers.get("access-control-allow-origin"), ours!.headers.get("access-control-allow-methods")]).toEqual([204, PAGE.origin, "POST"]);
  expect([theirs!.status, theirs!.headers.get("access-control-allow-origin")]).toEqual([403, null]);
  expect(got).toHaveLength(0);
});

test("refuses other sites, other keys, and what is too large", async () => {
  const refused = [
    await post(SENT.events, { "content-type": "text/plain" }),
    await post(SENT.events, { ...PAGE, origin: "https://evil.example" }),
    await post(SENT.events, { ...PAGE, origin: "null" }),
    await post(`${SENT.events}?key=vd_a-key`, PAGE),
    await post(`${SENT.events}?key=vb_1&key=vb_2`, PAGE),
    await post(SENT.events, PAGE, "x".repeat(MOST_THROUGH_A_RELAY + 1)),
  ];
  expect(refused.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 413]);
  expect(got).toHaveLength(0);
  use({ origins: (origin) => origin.endsWith(".partner.example") });
  expect((await post(SENT.events, { ...PAGE, origin: "https://a.partner.example" })).status).toBe(200);
});

test("the largest that a page sends passes, with room left", async () => {
  answer = () => Response.json({});
  const bodies: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_: string, { body }: { body: string }) => (bodies.push(body), new Response("{}"))) as never;
  // It keeps the one that was there when it was read.
  const { openSender } = await import("../../packages/web/src/page/send.ts?as=page" as string).finally(() => (globalThis.fetch = real)) as { openSender: typeof OpenSender };
  const { flush, send, forget } = openSender({ url: "https://vigie.example", key: "vb_page", service: "shop" }, () => true);
  const letters = "\u8a9e";
  for (let i = 0; i < 200; i++) send({ operation: "page.failed", error: { name: "Error", message: letters.repeat(500), stack: letters.repeat(8_000) }, breadcrumbs: JSON.stringify(Array(30).fill({ category: "ui.click", says: letters.repeat(60) })) });
  flush();
  forget();
  const largest = bodies.reduce((one, other) => (other.length > one.length ? other : one));
  expect(new TextEncoder().encode(largest).length).toBeLessThan(MOST_THROUGH_A_RELAY / 2);
  expect((await post(SENT.events, PAGE, largest)).status).toBe(200);
});

test("a body that says no length is stopped where it becomes too large", async () => {
  const request = call(`http://127.0.0.1:${port}/telemetry${SENT.events}`, { method: "POST", headers: PAGE });
  request.on("error", () => {});
  const said = once(request, "response");
  for (let i = 0; i < 20; i++) request.write("x".repeat(64 * 1024));
  const [response] = (await said) as [{ statusCode: number }];
  expect(response.statusCode).toBe(413);
  request.destroy();
  expect(got).toHaveLength(0);
});

test("passes on a release, bytes as they are, with the key of a deploy only", async () => {
  answer = () => Response.json({ ok: true });
  const zipped = Bun.gzipSync('{"map":1}');
  const said = await post(`${RELEASED.sourceMaps}?id=1&version=abc&token=SECRET`, { ...RELEASE, "content-encoding": "gzip", "x-vigie-project": "shop", cookie: "a=SECRET" }, zipped);
  expect([said.status, await said.json()]).toEqual([200, { ok: true }]);
  expect(got[0]!.url).toBe("/api/source-maps?id=1&version=abc");
  expect([got[0]!.headers.get("authorization"), got[0]!.headers.get("content-encoding"), got[0]!.headers.get("x-vigie-project"), got[0]!.headers.get("cookie")]).toEqual([RELEASE.authorization, "gzip", "shop", null]);
  const refused = await Promise.all(["", "Bearer vb_page", "Bearer vk_app", "Basic vd_a-key", "Bearer vd_"].map((authorization) => post(RELEASED.deployments, { ...RELEASE, authorization })));
  expect(refused.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401]);
  expect(got).toHaveLength(1);
});

test("opens no other door of Vigie, and none for a release unless the app says so", async () => {
  const all = { ...PAGE, ...RELEASE };
  const paths = ["", "/", "/mcp", "/otlp/v1/logs", SENT.logs, SENT.definitions, "/v1/../api/tokens", "/api/definitions", "/api/definitions/restore", "/api/deployments/1", "//api/deployments", "/api%2Fdeployments"];
  for (const path of paths) expect((await post(path, all)).status, path).toBe(404);
  for (const [path, method] of [[RELEASED.deployments, "GET"], [RELEASED.deployments, "DELETE"], [SENT.events, "GET"]] as const) expect((await post(path, all, "", method)).status, `${method} ${path}`).toBe(404);
  use({ releases: false });
  for (const path of Object.values(RELEASED)) expect((await post(path, all)).status, path).toBe(404);
  expect(got).toHaveLength(0);
  // Nor by its own address: what is not on its list is not there, and neither is the folder of version 1.
  use();
  expect((await post(RELEASED.pushed, all)).status).toBe(404);
  const [ofPage, ofCi] = [relay({ url: vigie.url.href }), relayReleases({ url: vigie.url.href })];
  const asked = (path: string) => new Request(`https://shop.example/any/path${path}`, { method: "POST", headers: all, body: "{}" });
  expect((await ofPage(asked(RELEASED.deployments))).status).toBe(404);
  expect((await ofCi(asked(SENT.events))).status).toBe(404);
  expect(got).toHaveLength(0);
});

test("stops an address that sends too much, and not its neighbour", async () => {
  let at = 0;
  use({}, { now: () => at });
  ip = "2001:db8:1:1::5";
  const all = await Promise.all(Array.from({ length: 310 }, () => post(SENT.events, PAGE).then(({ status }) => status)));
  expect(all.filter((status) => status === 429).length).toBeGreaterThanOrEqual(10);
  // Another address of the same line.
  ip = "2001:db8:1:1::6";
  const said = await post(SENT.events, PAGE);
  expect([said.status, Number(said.headers.get("retry-after"))]).toEqual([429, 1]);
  ip = "2001:db8:1:2::5";
  expect((await post(SENT.events, PAGE)).status).toBe(200);
  ip = "2001:db8:1:1::5";
  at = 1_000;
  expect((await post(SENT.events, PAGE)).status).toBe(200);
});

/** A request whose body has begun and does not end. */
async function begun(path: string, headers: Record<string, string>) {
  const socket = connect(port, "127.0.0.1").on("error", () => {});
  await once(socket, "connect");
  socket.write(`POST /telemetry${path} HTTP/1.1\r\nhost: a\r\ncontent-length: 1000\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n[`);
  return socket;
}

test("a page that closes while it sends does not silence the others", async () => {
  const cut = await begun(SENT.events, PAGE);
  await Bun.sleep(50);
  cut.destroy();
  await Bun.sleep(50);
  expect((await post(SENT.events, PAGE)).status).toBe(200);
  expect(got).toHaveLength(1);
});

test("holds only a few calls of a release at once", async () => {
  const waiting = await Promise.all(Array.from({ length: 8 }, () => begun(RELEASED.sourceMaps, RELEASE)));
  await Bun.sleep(50);
  const refused = await post(RELEASED.sourceMaps, RELEASE);
  expect([refused.status, refused.headers.get("retry-after")]).toEqual([503, "1"]);
  // What a page sends has a share of its own.
  expect((await post(SENT.events, PAGE)).status).toBe(200);
  for (const each of waiting) each.destroy();
  await Bun.sleep(50);
  expect((await post(RELEASED.sourceMaps, RELEASE)).status).toBe(200);
});

test("when Vigie is away a page hears nothing of it and waits once, and a CI is told", async () => {
  let at = 0;
  let asked = 0;
  const gone: typeof fetch = Object.assign(async () => (asked++, Promise.reject(new Error("refused"))), { preconnect() {} });
  use({}, { ask: gone, now: () => at });
  for (let i = 0; i < 3; i++) expect((await post(SENT.events, PAGE)).status).toBe(202);
  expect(asked).toBe(1);
  expect((await post(RELEASED.deployments, RELEASE)).status).toBe(503);
  // Later it is asked again.
  at = 16_000;
  await post(SENT.events, PAGE);
  expect(asked).toBe(3);
  // A proxy that answers for a Vigie that restarts.
  use();
  answer = () => new Response("Bad gateway", { status: 502 });
  expect((await post(SENT.events, PAGE)).status).toBe(202);
  // No Vigie at all, as on a machine of one's own.
  use({ url: undefined });
  expect([(await post(SENT.events, PAGE)).status, (await post(RELEASED.deployments, RELEASE)).status]).toEqual([202, 503]);
});

test("follows no redirect: a key would go where it points", async () => {
  answer = () => new Response(null, { status: 307, headers: { location: `${vigie.url.href}elsewhere` } });
  expect((await post(RELEASED.deployments, RELEASE)).status).toBe(503);
  expect(got).toHaveLength(1);
});

test("takes every address that our page package and our CLI's deploy ask for", async () => {
  const said = new Set<string>();
  const read = async (pattern: string) => {
    for (const file of new Glob(pattern).scanSync({ cwd: `${import.meta.dir}/../..` })) for (const [path] of (await Bun.file(`${import.meta.dir}/../../${file}`).text()).matchAll(/(?<=[}"`])\/(?:v1|api)\/[a-z-]+(?:\/[a-z-]+)?(?=[?"`])/g)) said.add(path);
  };
  await read("packages/web/{src,plugin}/**/*.ts");
  await read("cli/commands/{deploy,sourcemaps}.ts");
  expect(said.size).toBeGreaterThan(1);
  said.delete(RELEASED.pushed);
  for (const path of said) expect((await post(path, { ...PAGE, ...RELEASE })).status, path).toBe(200);
});

test("answers a Request with a Response, for whatever host has them", async () => {
  const handle = relay({ url: vigie.url.href, key: "vb_known", origins: ["https://shop.example"], services: ["shop-web"], ip: (request) => request.headers.get("cf-connecting-ip") });
  const ask = (method: string, body?: string, headers: Record<string, string> = PAGE, query = "?sent=1") => handle(new Request(`https://shop.example/vigie/v1/events${query}`, { method, headers: { ...headers, "cf-connecting-ip": "203.0.113.7" }, body }));
  const before = await ask("OPTIONS");
  expect([before.status, before.headers.get("access-control-allow-origin")]).toEqual([204, PAGE.origin]);
  const said = await ask("POST", '[{"service":"shop-web","operation":"cart.opened"}]');
  expect(said.status).toBe(200);
  expect([got[0]!.url, got[0]!.headers.get("x-forwarded-for")]).toEqual(["/v1/events?key=vb_known&sent=1", "203.0.113.7"]);
  // Its own key, whatever a page says, and its own names.
  await ask("POST", "[]", PAGE, "?key=vb_other");
  expect(got[1]!.url).toBe("/v1/events?key=vb_known");
  const refused = [await ask("POST", '[{"service":"billing"}]'), await ask("POST", '{"service.name":"billing"}'), await ask("POST", '[{"service":"shop-web"}]', { ...PAGE, origin: "https://evil.example" }), await ask("POST", "not json"), await ask("GET")];
  expect(refused.map(({ status }) => status)).toEqual([403, 403, 403, 400, 404]);
  expect(got).toHaveLength(2);
});

test("a relay that adds a key says whose pages may use it, and adds no key that opens more than a page's", () => {
  const url = vigie.url.href;
  expect(() => relay({ url, key: "vb_known" } as never)).toThrow("needs `origins`");
  for (const key of ["vk_app", "vd_deploy", "va_reads"]) expect(() => relay({ url, key, origins: ["https://shop.example"] })).toThrow("begins with vb_");
});

test("a page that brings its own key needs no list of sites here: Vigie has the one of its key", async () => {
  use({ origins: undefined });
  const said = await post(`${SENT.events}?key=vb_page`, { ...PAGE, origin: "https://anywhere.example" });
  expect([said.status, said.headers.get("access-control-allow-origin")]).toEqual([200, "https://anywhere.example"]);
});

test("visitors that nobody can tell apart are not stopped for one another", async () => {
  ip = null as never;
  const all = await Promise.all(Array.from({ length: 60 }, () => post(SENT.events, PAGE).then(({ status }) => status)));
  for (let i = 0; i < 5; i++) all.push(...(await Promise.all(Array.from({ length: 60 }, () => post(SENT.events, PAGE).then(({ status }) => status)))));
  expect(new Set(all)).toEqual(new Set([200]));
});

/** 350 at once, and how many were stopped. */
async function stopped(send: (nth: number) => Promise<{ status: number }>, many = 350) {
  const all: number[] = [];
  for (let from = 0; from < many; from += 50) all.push(...(await Promise.all(Array.from({ length: Math.min(50, many - from) }, async (_, i) => (await send(from + i)).status))));
  return all.filter((status) => status === 429).length;
}
const from = (nth: number) => `198.51.${nth >> 8}.${nth & 255}`;
/** What Node, Express and Nest give, with the address of the proxy, as a server that listens to IPv4 and IPv6 has it. */
const ofNode = (forwarded: string | undefined, more: { ip?: string; peer?: string } = {}) => ({
  method: "POST", url: "/vigie/v1/events", headers: { ...PAGE, "x-forwarded-for": forwarded }, ...(more.ip && { ip: more.ip }), socket: { remoteAddress: more.peer ?? "::ffff:10.0.0.2" },
  async *[Symbol.asyncIterator]() { yield new TextEncoder().encode("[]"); },
});
const byNode = (handle: ReturnType<typeof relay.node>) => (forwarded: string | undefined, more?: Parameters<typeof ofNode>[1]) =>
  new Promise<{ status: number }>((resolve) => void handle(ofNode(forwarded, more), { writeHead: (status) => ({ end: () => resolve({ status }) }) }));
const byRequest = (handle: ReturnType<typeof relay>) => (forwarded: string) => handle(new Request("https://shop.example/vigie/v1/events", { method: "POST", headers: { ...PAGE, "x-forwarded-for": forwarded }, body: "[]" }));
const RULES = { url: undefined, origins: SITES };

test("visitors of IPv4 are told apart on a server that listens to IPv6 too", async () => {
  use({ url: undefined });
  ip = "::ffff:203.0.113.9";
  expect(await stopped(() => post(SENT.events, PAGE))).toBeGreaterThan(0);
  ip = "::ffff:198.51.100.4";
  expect((await post(SENT.events, PAGE)).status).toBe(202);
});

test("behind a proxy that is named, each visitor has a limit of their own", async () => {
  for (const send of [byNode(relay.node({ ...RULES, proxies: 1 })), byRequest(relay({ ...RULES, proxies: 1 }))]) {
    expect(await stopped((nth) => send(from(nth)))).toBe(0);
    // What the visitor wrote there itself stands before what the proxy wrote, and is not read.
    expect(await stopped((nth) => send(`${from(nth)}, 203.0.113.9`))).toBeGreaterThan(0);
  }
  // A CDN, and a proxy behind it. The CDN says the port too.
  const two = byNode(relay.node({ ...RULES, proxies: 2 }));
  expect(await stopped((nth) => two(`${from(nth)}:${4_000 + nth}, 192.0.2.8`))).toBe(0);
  expect(await stopped((nth) => two(`${from(nth)}, 203.0.113.9:${4_000 + nth}, 192.0.2.8`))).toBeGreaterThan(0);
});

test("a header that nobody vouches for changes nothing", async () => {
  expect(await stopped((nth) => byNodeDefault(from(nth)))).toBeGreaterThan(0);
  // Express has read it, because the app told it to.
  const express = byNode(relay.node(RULES));
  expect(await stopped((nth) => express(from(nth), { ip: from(nth) }))).toBe(0);
  // The word of the app is the last one.
  const own = byNode(relay.node({ ...RULES, ip: ({ headers }) => String(headers["x-forwarded-for"]) }));
  expect(await stopped((nth) => own(from(nth)))).toBe(0);
});
const byNodeDefault = byNode(relay.node(RULES));

test("all of them together have a limit too, whoever they say they are", async () => {
  let at = 0;
  use({ url: undefined }, { now: () => at });
  const answer = ofPages({ ...RULES }, { now: () => at });
  const send = (who: string | null) => answer({ method: "POST", url: SENT.events, headers: PAGE, body: { async *[Symbol.asyncIterator]() {} }, ip: who });
  for (const who of [from, () => null, (nth: number) => `not an address ${nth}`]) {
    expect(await stopped((nth) => send(who(nth)), 6_000)).toBe(0);
    expect((await send(who(6_001))).status).toBe(429);
    at += 60_000;
  }
  // Who sends too much is stopped before they take the share of the others.
  expect(await stopped(() => send("203.0.113.9"), 7_000)).toBe(6_700);
  expect((await send("203.0.113.10")).status).toBe(202);
});

test("an address that is none is not passed on, and stops nothing", async () => {
  ip = "203.0.113.9\r\nx-evil: 1";
  expect([(await post(SENT.events, PAGE)).status, got[0]!.headers.get("x-forwarded-for")]).toEqual([200, null]);
});

test("says once what to set when every visitor has one address, and nothing to who has said it", () => {
  const wrong = said.filter((text) => text.includes("Every visitor of the relay"));
  expect(wrong).toHaveLength(1);
  expect(wrong[0]).toContain("relay({ proxies: 1 })");
});
test("in development the first request says it, before anybody is stopped", async () => {
  const tell = async (code: string) => {
    const child = Bun.spawn([process.execPath, "-e", `
      import { relay } from "${import.meta.dir}/../../sdk/relay.ts";
      const send = (options, forwarded) => relay({ url: undefined, ...options })(new Request("https://shop.example/vigie/v1/events", { method: "POST", headers: { origin: "https://shop.example", ...(forwarded && { "x-forwarded-for": forwarded }) }, body: "[]" }));
      ${code}`], { env: { ...process.env, NODE_ENV: "development" }, stderr: "pipe" });
    await child.exited;
    return new Response(child.stderr).text();
  };
  expect(await tell(`await send({}, "203.0.113.9"); await send({}, "203.0.113.9");`)).toBe("[vigie] Every visitor of the relay seems to come from one address, so they share one limit. Say how many proxies stand in front of this app: relay({ proxies: 1 }). In Express, app.set(\"trust proxy\", 1) does it too.\n");
  expect(await tell(`await send({ proxies: 1 }, "203.0.113.9"); await send({});`)).toBe("");
});

test("in Express and in Fastify, by the proxy that each of them is told of", async () => {
  const inExpress = express().set("trust proxy", 1).use("/vigie", relay.node(RULES));
  const inFastify = fastify();
  const handle = relay.node({ ...RULES, proxies: 1 });
  void inFastify.register(async (own) => {
    own.removeAllContentTypeParsers();
    own.addContentTypeParser("*", (_request, _body, done) => done(null));
    own.all("/vigie/*", async (request, reply) => {
      reply.hijack();
      await handle(request.raw, reply.raw);
    });
  });
  const listening = inExpress.listen(0, "127.0.0.1");
  await once(listening, "listening");
  const addresses = [`http://127.0.0.1:${(listening.address() as AddressInfo).port}`, await inFastify.listen({ port: 0, host: "127.0.0.1" })];
  try {
    for (const address of addresses) {
      const send = (forwarded: string) => fetch(`${address}/vigie/v1/events`, { method: "POST", headers: { ...PAGE, "x-forwarded-for": forwarded }, body: "[]" });
      expect(await stopped((nth) => send(from(nth)))).toBe(0);
      expect(await stopped((nth) => send(`${from(nth)}, 203.0.113.9`))).toBeGreaterThan(0);
    }
  } finally {
    listening.close();
    await inFastify.close();
  }
});
