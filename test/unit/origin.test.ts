import { expect, test } from "bun:test";
import { handleApp } from "../../server/app.ts";
import { isFromAnotherSite, isOurAddress } from "../../server/lib/origin.ts";

/** Unit tests run in local mode, at http://localhost:4310. */
const from = (url: string, origin?: string) => new Request(url, { method: "POST", headers: origin ? { origin } : {} });

test("on a machine without sign-in, only Vigie's own pages and programs may ask", () => {
  const own = "http://localhost:4310/api/sql";
  expect(isFromAnotherSite(from(own))).toBe(false);
  expect(isFromAnotherSite(from(own, "http://localhost:4310"))).toBe(false);
  expect(isFromAnotherSite(from("http://127.0.0.1:4310/api/sql", "http://127.0.0.1:4310"))).toBe(false);
  expect(isFromAnotherSite(from(own, "https://news.example"))).toBe(true);
  expect(isFromAnotherSite(from(own, "null"))).toBe(true);
});

test("a website's name that points at this machine is not Vigie's address", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]", "vigie", "host.docker.internal", "vigie.localhost"]) expect(isOurAddress(from(`http://${host}:4310/`)), host).toBe(true);
  expect(isOurAddress(from("http://news.example:4310/"))).toBe(false);
});

test("the app itself holds to both", async () => {
  const status = async (url: string, method: string, origin?: string) => (await handleApp(new Request(url, { method, headers: origin ? { origin } : {} }), "127.0.0.1")).status;
  expect(await status("http://localhost:4310/api/nothing", "POST", "https://news.example")).toBe(403);
  expect(await status("http://localhost:4310/api/nothing", "POST", "http://localhost:4310")).toBe(404);
  expect(await status("http://localhost:4310/api/nothing", "POST")).toBe(404);
  expect(await status("http://news.example:4310/api/nothing", "GET")).toBe(421);
  expect(await status("http://news.example:4310/mcp", "POST")).toBe(421);
});
