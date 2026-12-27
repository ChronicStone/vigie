/** `vigie pages`: one build that goes to two places. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { changePages, pages } from "../../cli/commands/pages.ts";

const folder = mkdtempSync(join(tmpdir(), "vigie-pages-"));
const at = (name: string) => join(folder, name);
const read = (name: string) => readFileSync(at(name), "utf8");
const OPTIONS = { service: "shop", url: "https://vigie.example.com", key: "vb_1", environment: "production", release: "1", build: "b1", origins: ["https://api.shop.example"] };
const page = (title: string) => `<!doctype html><html><head><title>${title}</title><script id="vigie" data-options="${JSON.stringify(OPTIONS).replaceAll('"', "&quot;")}" defer src="/assets/vigie-1.js"></script></head></html>`;
const optionsOf = (html: string) => JSON.parse(/data-options="([^"]*)"/.exec(html)![1]!.replaceAll("&quot;", '"'));

beforeEach(() => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(at("guides"), { recursive: true });
  writeFileSync(at("index.html"), page("Shop"));
  writeFileSync(at("guides/first.html"), page("Guide"));
  writeFileSync(at("plain.html"), "<p>No tag</p>");
  writeFileSync(at("app.js"), 'const tag = `<script id="vigie" data-options="{}"></script>`;');
  for (const name of ["index.html.gz", "index.html.br"]) writeFileSync(at(name), gzipSync("the build before"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("what is said is written in every page, and the rest stays as the build wrote it", () => {
  expect(changePages(folder, { env: "staging", key: "vb_2", version: "abc", url: "https://staging.example.com/", origins: "https://api.staging.example, https://pay.staging.example" })).toEqual({ changed: 2, without: 1 });
  for (const name of ["index.html", "guides/first.html"]) expect(optionsOf(read(name))).toEqual({ ...OPTIONS, environment: "staging", key: "vb_2", release: "abc", url: "https://staging.example.com", origins: ["https://api.staging.example", "https://pay.staging.example"] });
  // The one that a server sends in its place.
  expect(gunzipSync(readFileSync(at("index.html.gz"))).toString()).toBe(read("index.html"));
  expect(brotliDecompressSync(readFileSync(at("index.html.br"))).toString()).toBe(read("index.html"));
  expect(read("app.js")).toContain('data-options="{}"');
  // Back again, to the letter.
  changePages(folder, { env: "production", key: "vb_1", version: "1", url: "https://vigie.example.com", origins: "https://api.shop.example" });
  expect(read("index.html")).toBe(page("Shop"));
});

test("--off takes it away, and can be said twice", () => {
  expect(changePages(folder, { off: true })).toEqual({ changed: 2, without: 1 });
  expect(read("index.html")).toBe("<!doctype html><html><head><title>Shop</title></head></html>");
  expect(changePages(folder, { off: true })).toEqual({ changed: 0, without: 3 });
});

test("what cannot be meant is refused, and no page is touched", () => {
  for (const [asked, says] of [
    [{}, "Say what to change"],
    // Everyone can read what is in a page.
    [{ key: "vk_secret" }, "begins with vb_"],
    [{ url: "vigie.example.com" }, "is not one"],
    [{ off: true, env: "staging" }, "nothing else to write"],
  ] as const) expect(() => changePages(folder, asked)).toThrow(says);
  writeFileSync(at("guides/first.html"), '<script id="vigie" data-options="{broken"></script>');
  expect(() => changePages(folder, { env: "staging" })).toThrow();
  expect(read("index.html")).toBe(page("Shop"));
  rmSync(at("index.html"));
  rmSync(at("guides"), { recursive: true });
  expect(() => changePages(folder, { env: "staging" })).toThrow("has the tag of Vigie");
  expect(() => changePages(at("nowhere"), { env: "staging" })).toThrow("is not a folder");
  expect(() => pages(undefined, { env: "staging" })).toThrow("Say where the pages are");
});

test("a page in another writing changes nothing at all", () => {
  writeFileSync(at("old.html"), Buffer.from(page("Café"), "latin1"));
  const before = read("index.html");
  expect(() => changePages(folder, { env: "staging" })).toThrow("not written in UTF-8");
  expect(read("index.html")).toBe(before);
});
