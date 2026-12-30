/** How an app ends: at once when it says `process.exit`, never more than two seconds later for a Vigie that is away, and with what its last job said when Vigie is there. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ending, endingAlone } from "../fixtures/away.ts";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const app = join(root, "test/fixtures/ending.mjs");
const alone = mkdtempSync(join(tmpdir(), "vigie-ending-"));
afterAll(() => rmSync(alone, { recursive: true, force: true }));

let file: string | undefined;
async function inOneFile() {
  if (file) return [file];
  const outfile = join(alone, "shop");
  const { success, logs } = await Bun.build({ entrypoints: [app.replace(".mjs", "-one.mjs")], compile: { outfile }, throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return [(file = outfile)];
}
const ways: [string, () => Promise<string[]>][] = [
  ["Node.js", async () => ["node", "--import", "@vigiejs/sdk/register", app]],
  ["Bun", async () => [process.execPath, "--preload", "@vigiejs/sdk/register", app]],
  ["one compiled file", inOneFile],
];
const HOWS = [["", "that leaves its end to Node"], ["closes", "that closes and has nothing left to do"], ["exits", "that closes and says `process.exit(3)`"]] as const;

describe.each(ways)("under %s, an app", (_, command) => {
  test.each(HOWS)("%p, %s, has said all that it did", async (how) => {
    const vigie = standIn();
    try {
      const { ms, code, signal, out } = await ending(await command(), vigie.url, { cwd: root, env: { HOW: how } });
      expect({ code, signal }).toEqual(how === "" ? { code: null, signal: "SIGTERM" } : { code: how === "exits" ? 3 : 0, signal: null });
      expect(out).not.toContain("AFTER THE EXIT");
      expect(ms).toBeLessThan(1_000);
      const said = JSON.stringify(vigie.events);
      expect(said).toContain("first is over");
      if (how) expect(said).toContain("last is over");
    } finally {
      await vigie.stop();
    }
  }, 60_000);

  test.each(HOWS)("%p, %s, ends in time when Vigie is away", async (how) => {
    const { refused, unheard } = await endingAlone(await command(), { cwd: root, env: { HOW: how } });
    expect(refused.ms).toBeLessThan(how === "exits" ? 400 : 1_500);
    expect(unheard.ms).toBeLessThan(how === "exits" ? 400 : 2_300);
    for (const { out, code } of [refused, unheard]) expect([out.includes("AFTER"), code]).toEqual([false, how === "exits" ? 3 : how ? 0 : null]);
  }, 60_000);
});
