import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { rolldown } from "rolldown";

const root = join(import.meta.dir, "../..");
/** What a page downloads for this code, minified and gzipped, as Vite builds it. */
async function weight(code: string) {
  const folder = mkdtempSync(join(tmpdir(), "vigie-weight-"));
  try {
    writeFileSync(join(folder, "page.ts"), code.replace("@vigiejs/sdk", join(root, "sdk/index.ts")));
    const built = await rolldown({ input: join(folder, "page.ts"), platform: "browser", /* As its package.json says. */ treeshake: { moduleSideEffects: false } });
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
  expect(all.bytes).toBeLessThan(6_450);
  for (const { text } of [events, all]) expect(text).not.toMatch(/AsyncLocalStorage|async_hooks/);
});
