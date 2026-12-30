import { beforeAll, describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { fromCi } from "../../cli/commands/ci.ts";
import { markerOf } from "../../cli/commands/mark.ts";
import { mayComeFrom, siteNamed, waitBefore } from "../../server/ingest/browser.ts";
import { readBody } from "../../server/ingest/body.ts";
import { senderOf } from "../../server/ingest/key.ts";
import { eventsOf, nanoOf } from "../../server/ingest/json.ts";
import { asService } from "../../server/ingest/resource.ts";
import { answerLink, linkRequest, pollLink, startLink } from "../../server/state/links.ts";
import { createToken, rotateToken } from "../../server/state/tokens.ts";
import { owner, startAccounts } from "../support/new-server.ts";

beforeAll(startAccounts);

describe("a key for a page", () => {
  test("names its sites, and takes a whole family of them", () => {
    expect([siteNamed("HTTPS://Shop.example/"), siteNamed("https://*.shop.example"), siteNamed("http://localhost:5173")]).toEqual(["https://shop.example", "https://*.shop.example", "http://localhost:5173"]);
    for (const text of ["*", "shop.example", "https://*", "https://shop.example/cart", "javascript:alert(1)", "https://a b"]) expect(siteNamed(text)).toBeNull();
    const sites = ["https://shop.example", "https://*.shop.example"];
    for (const origin of ["https://shop.example", "https://eu.shop.example", "https://a.b.shop.example"]) expect(mayComeFrom(origin, sites)).toBe(true);
    for (const origin of ["http://shop.example", "https://shop.example.evil.example", "https://evilshop.example", "https://shop.example:8443", "null"]) expect(mayComeFrom(origin, sites)).toBe(false);
    // One's own machine without a port is every port of it, and no other one's.
    for (const origin of ["http://localhost", "http://localhost:3000"]) expect(mayComeFrom(origin, ["http://localhost"])).toBe(true);
    for (const origin of ["https://localhost:3000", "http://localhost:3000.evil.example", "http://127.0.0.1:3000", "http://shop.localhost:3000"]) expect(mayComeFrom(origin, ["http://localhost"])).toBe(false);
    expect(mayComeFrom("http://localhost:3000", ["http://localhost:5173"])).toBe(false);
  });

  test("comes with the key of the servers, from one yes to an installer", () => {
    const { code, secret } = startLink({ from: "192.0.2.1", service: "shop", pages: ["shop web", "shop-admin", "shop-admin"] });
    expect(linkRequest(code)).toMatchObject({ service: "shop", pages: ["shop-web", "shop-admin"] });
    expect(pollLink(secret)).toEqual({ status: "pending" });
    answerLink({ code, allow: true, environment: "STG" }, owner);
    const given = pollLink(secret);
    if (given.status !== "approved") throw new Error(given.status);
    expect(senderOf(given.key!)).toMatchObject({ origin: { environment: "STG" }, browser: null });
    expect(Object.keys(given.pages!)).toEqual(["shop-web", "shop-admin"]);
    expect(senderOf(given.pages!["shop-web"]!)).toMatchObject({ origin: { environment: "STG" }, browser: { service: "shop-web", origins: ["http://localhost", "http://127.0.0.1"] } });
    expect(pollLink(secret).status).toBe("expired");
    // Nothing but pages: no key of a server lies around that nobody uses.
    const alone = startLink({ from: "192.0.2.1", service: "shop-web", pages: ["shop-web"], server: false });
    answerLink({ code: alone.code, allow: true }, owner);
    // Said as the app says it, and heard as Vigie calls it.
    const named = startLink({ from: "192.0.2.1", service: "shop", pages: [] });
    expect(answerLink({ code: named.code, allow: true, environment: "production" }, owner)).toMatchObject({ environment: "PRD" });
    expect(pollLink(named.secret)).toMatchObject({ status: "approved", environment: "PRD" });
    expect(pollLink(alone.secret)).toMatchObject({ status: "approved", key: undefined, pages: { "shop-web": expect.stringMatching(/^vb_/) } });
  });

  test("needs a site, sends under its own name, and stays the same kind when it is rotated", () => {
    expect(() => createToken({ kind: "browser", name: "Web" }, owner)).toThrow("which sites");
    expect(() => createToken({ kind: "browser", name: "Web", sites: ["shop.example"] }, owner)).toThrow("not the address of a site");
    const made = createToken({ kind: "browser", name: "Shop web", sites: ["https://shop.example"], perMinute: 50 }, owner);
    expect(made.secret).toMatch(/^vb_\w+$/);
    const browser = { origins: ["https://shop.example"], service: "Shop-web", perMinute: 50 };
    expect(senderOf(made.secret)?.browser).toEqual(browser);
    expect(senderOf(rotateToken({ id: made.id }, owner).secret)?.browser).toEqual(browser);
  });

  test("may name the services that share it, which a new secret keeps", () => {
    const sites = ["https://*.shop.example"];
    expect(() => createToken({ kind: "browser", name: "Web", sites, services: ["shop web"] }, owner)).toThrow("not the name of a service");
    // It would be given the errors of the others.
    expect(() => createToken({ kind: "browser", name: "shop", sites, services: ["shop", "help"] }, owner)).toThrow('"shop" is one of the services of this key');
    expect(createToken({ kind: "browser", name: "shop", sites, services: ["shop"] }, owner).secret).toStartWith("vb_");
    const made = createToken({ kind: "browser", name: "Pages", sites, services: ["shop", "help", "shop"] }, owner);
    for (const secret of [made.secret, rotateToken({ id: made.id }, owner).secret]) expect(senderOf(secret)?.browser).toMatchObject({ service: "Pages", services: ["shop", "help"] });
  });

  test("lets a burst through and stops a flood, and one visitor never uses up what all share", () => {
    const at = 1_000_000;
    const waits = (key: string, address: string | null, times: number, now = at) => Array.from({ length: times }, () => waitBefore(key, { perMinute: 300 }, address, now)).filter(Boolean).length;
    expect(waits("k1", "10.0.0.1", 100)).toBe(40);
    expect(waits("k1", "10.0.0.2", 60)).toBe(0);
    expect(waits("k2", null, 301)).toBe(1);
    expect(waitBefore("k2", { perMinute: 300 }, null, at)).toBe(1);
    expect(waitBefore("k2", { perMinute: 300 }, null, at + 1_000)).toBe(0);
  });

  test("whatever a page says, its telemetry is its own service's", () => {
    const named = (value: string) => ({ key: "service.name", value: { stringValue: value } });
    const sent = { resourceLogs: [{ resource: { attributes: [named("api"), named("till"), { key: "a", value: {} }] }, scopeLogs: [] }, {}] };
    const web = asService(structuredClone(sent), { service: "web", services: ["till", "desk"] });
    expect(web.resourceLogs.map(({ resource }) => resource?.attributes.at(-1))).toEqual([named("till"), named("web")]);
    const others: string[] = [];
    expect(asService(structuredClone(sent), { service: "web", services: ["till"], other: (said, given) => others.push(`${said} as ${given}`) }).resourceLogs.map(({ resource }) => resource?.attributes.at(-1))).toEqual([named("till"), named("till")]);
    expect(others).toEqual([]);
    expect(asService(sent, { service: "web" })).toEqual({ resourceLogs: [{ resource: { attributes: [{ key: "a", value: {} }, named("web")] }, scopeLogs: [] }, { resource: { attributes: [named("web")] } }] } as never);
  });
});

describe("a body", () => {
  const sent = (body: BodyInit, encoding?: string) => new Request("http://vigie.example", { method: "POST", body, headers: encoding ? { "content-encoding": encoding } : {} });
  test("is unpacked up to a limit, so a small one never fills the memory", async () => {
    expect(new TextDecoder().decode(await readBody(sent(gzipSync("hello"), "gzip")))).toBe("hello");
    const bomb = gzipSync(new Uint8Array(5 * 1024 * 1024));
    expect(bomb.byteLength).toBeLessThan(10_000);
    await expect(readBody(sent(bomb, "gzip"), 1024 * 1024)).rejects.toMatchObject({ status: 413 });
    await expect(readBody(sent("hello", "gzip"))).rejects.toMatchObject({ status: 400 });
    await expect(readBody(sent("hello", "zstd"))).rejects.toMatchObject({ status: 415 });
  });

  test("that is too large is refused before all of it is in memory, also when its size is not said", async () => {
    let read = 0;
    const endless = new ReadableStream({
      pull(stream) {
        read += 64 * 1024;
        stream.enqueue(new Uint8Array(64 * 1024));
      },
    });
    await expect(readBody(sent(endless), 1024 * 1024)).rejects.toMatchObject({ status: 413 });
    expect(read).toBeLessThan(2 * 1024 * 1024);
    const said = new Request("http://vigie.example", { method: "POST", body: "small", headers: { "content-length": "9000000" } });
    await expect(readBody(said, 1024 * 1024)).rejects.toMatchObject({ status: 413 });
  });
});

describe("plain events", () => {
  test("are one object, a list, or one a line, and what is wrong is named by its place", () => {
    expect(eventsOf('{"message":"Paid"}').events).toEqual([{ event: 1, value: { message: "Paid" } }]);
    expect(eventsOf('[{"a":1},7,{"b":2}]')).toMatchObject({ events: [{ event: 1 }, { event: 3 }], refused: [{ event: 2 }] });
    const lines = eventsOf('{"a":1}\n\nnope\n"text"\n{"b":2}\n');
    expect(lines.events.map(({ event }) => event)).toEqual([1, 5]);
    expect(lines.refused.map(({ event }) => event)).toEqual([3, 4]);
  });

  test("have a time in any of the usual ways", () => {
    const wanted = "1798160000000000000";
    for (const time of [1_798_160_000, 1_798_160_000_000, 1_798_160_000_000_000, "1798160000000000000", "1798160000", "2026-12-25T00:53:20Z"]) expect(nanoOf(time)).toBe(wanted);
    for (const time of ["soon", -5, {}, true, 1e300]) expect(nanoOf(time)).toBeNull();
  });
});

describe("a CI says where a marker comes from", () => {
  test("in the five Vigie knows", () => {
    expect(fromCi({ GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "acme/shop", GITHUB_RUN_ID: "5", GITHUB_SHA: "abc", GITHUB_REF_NAME: "9/merge", GITHUB_HEAD_REF: "fix-cart", GITHUB_ACTOR: "ada" })).toEqual({ source: "GitHub Actions", url: "https://github.com/acme/shop/actions/runs/5", commit: "abc", branch: "fix-cart", author: "ada" });
    expect(fromCi({ GITLAB_CI: "true", CI_PIPELINE_URL: "https://git.example/p/1", CI_COMMIT_SHA: "abc", CI_COMMIT_REF_NAME: "main", GITLAB_USER_LOGIN: "" })).toEqual({ source: "GitLab", url: "https://git.example/p/1", commit: "abc", branch: "main" });
    expect(fromCi({ CIRCLECI: "true", CIRCLE_SHA1: "abc", CIRCLE_BRANCH: "main" })).toEqual({ source: "CircleCI", commit: "abc", branch: "main" });
    expect(fromCi({ BUILDKITE: "true", BUILDKITE_COMMIT: "abc" })).toEqual({ source: "Buildkite", commit: "abc" });
    expect(fromCi({ VERCEL: "1", VERCEL_URL: "shop.example", VERCEL_GIT_COMMIT_SHA: "abc" })).toEqual({ source: "Vercel", url: "https://shop.example", commit: "abc" });
    expect(fromCi({ HOME: "/root" })).toBeNull();
  });

  test("and what someone writes counts before what the CI knows", () => {
    const ci = { source: "GitLab", url: "https://git.example/p/1", commit: "abc" };
    expect(markerOf({ title: "Sale", env: "PRD", link: "https://acme.example/sale" }, ci)).toMatchObject({ title: "Sale", environment: "PRD", url: "https://acme.example/sale", commit: "abc", source: "GitLab" });
    expect(markerOf({ title: "Sale" }, null)).toEqual({ title: "Sale", environment: undefined, url: undefined });
  });
});
