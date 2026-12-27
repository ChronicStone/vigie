import { Glob } from "bun";
import { expect, test } from "bun:test";
import { newId } from "@web/lib/id.ts";

test("an id is made as crypto.randomUUID makes it", () => {
  const some = Array.from({ length: 200 }, newId);
  for (const id of some) expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  expect(new Set(some).size).toBe(200);
});

// Vigie on a server of one's own is often opened in plain http, and there a browser leaves these out: whatever calls them breaks.
test("no page calls what a browser keeps for https", async () => {
  const src = `${import.meta.dir}/../../web/src`;
  const found: string[] = [];
  for (const file of new Glob("**/*.{ts,tsx}").scanSync(src)) {
    const text = (await Bun.file(`${src}/${file}`).text()).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    for (const [word] of text.matchAll(/crypto\.(?:randomUUID|subtle)|navigator\.(?:clipboard|share|serviceWorker|credentials|wakeLock|locks|mediaDevices|storage)\b/g)) found.push(`${file}: ${word}`);
  }
  expect(found).toEqual([]);
});
