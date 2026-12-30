import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { rolldown } from "rolldown";

const root = join(import.meta.dir, "../..");
/** What a page downloads for this code, minified and gzipped, as Vite builds it. */
async function weight(code: string, moduleSideEffects = false) {
  const folder = mkdtempSync(join(tmpdir(), "vigie-weight-"));
  try {
    writeFileSync(join(folder, "page.ts"), code.replace("@vigiejs/sdk", join(root, "sdk/index.ts")));
    const built = await rolldown({ input: join(folder, "page.ts"), platform: "browser", /* As its package.json says. */ treeshake: { moduleSideEffects } });
    const { output } = await built.generate({ format: "esm", minify: true });
    return { bytes: gzipSync(output[0].code).length, text: output[0].code };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const EVENTS = `const checkout = vigie.events("checkout", { opened: event({ items: count(), plan: choice(["free", "team"]) }, { client: true }), paid: event({ total: money("EUR") }) }); checkout.opened.emit({ items: 3 });`;

test("a page pays for what it uses of the SDK, and nothing of the server", async () => {
  const unused = await weight(`import { vigie } from "@vigiejs/sdk"; const never = () => vigie.events("a", {});`);
  const events = await weight(`import { vigie, event, count, money, choice } from "@vigiejs/sdk"; ${EVENTS}`);
  const all = await weight(`import { vigie, event, count, money, choice } from "@vigiejs/sdk"; vigie.start({ service: "web", url: "/vigie" }); ${EVENTS}`);
  expect(unused.bytes).toBeLessThan(60);
  expect(events.bytes).toBeLessThan(3_300);
  // With what sends: what is too large leaves in parts, and what cannot be written leaves the rest alone.
  expect(all.bytes).toBeLessThan(6_550);
  for (const { text } of [events, all]) expect(text).not.toMatch(/AsyncLocalStorage|async_hooks/);
});

test("a page that is followed holds back nothing: a few bytes in its HTML, a few in its app, and the rest after it", async () => {
  const part = (name: string) => readFileSync(join(root, "packages/web/build", name));
  const first = part("first.js");
  // What stands before the app. Lighthouse sees no difference at this size, and has to be asked again before it grows.
  expect(gzipSync(first).length).toBeLessThan(2_000);
  const early = await weight(`import ${JSON.stringify(join(root, "packages/web/build/page/bundled.js"))};`, true);
  expect(early.bytes).toBeLessThan(2_450);
  expect(gzipSync(part("late.js")).length).toBeLessThan(11_000);
  // It would end its own tag.
  expect(String(first)).not.toContain("</");
  // Neither names the rest as something that it needs: that would be loaded beside the app.
  for (const text of [String(first), early.text]) expect(text).not.toMatch(/\bimport\b|(?:modulep|p)reload/);
});
