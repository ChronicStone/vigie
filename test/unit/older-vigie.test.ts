/** What this version writes goes to a Vigie that may be older: then the word it lacks is named, and nobody looks for a mistake in their own files. */
import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../../cli/commands/definitions.ts";

const folder = mkdtempSync(join(tmpdir(), "vigie-older-"));
const file = join(folder, "vigie.ts");
writeFileSync(file, `import { vigie } from ${JSON.stringify(join(import.meta.dir, "../../sdk/index.ts"))};\nvigie.job("bills.send", { at: "08:00", monthDay: 5 });\n`);
let problems: object[] = [];
let vigie: string | undefined;
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ problems, changes: [], findings: [], differs: [], version: 1, vigie }) });
afterAll(() => { void server.stop(true); rmSync(folder, { recursive: true, force: true }); });

async function said() {
  const lines: string[] = [];
  const log = spyOn(console, "log").mockImplementation((line = "") => void lines.push(String(line)));
  try {
    const code = await check(file, { url: `http://127.0.0.1:${server.port}`, token: "t" }).catch((error: Error & { code: number }) => (lines.push(error.message), error.code));
    return { code, says: Bun.stripANSI(lines.join("\n")) };
  } finally { log.mockRestore(); }
}

test("a word that the Vigie over there does not know", async () => {
  problems = [{ at: "jobs/bills.send.clock", says: '"monthDay" is not known here.' }];
  const { code, says } = await said();
  expect(code).toBe(4);
  expect(says).toContain("vigie.ts:2");
  // One before 2.4 says no version.
  expect(says).toContain("`monthDay` needs Vigie 2.4. This one is older.");
  expect(says).toContain("Nothing was changed. Update that Vigie first, then apply again.");
  vigie = "2.3.1";
  expect((await said()).says).toContain("`monthDay` needs Vigie 2.4. This one is 2.3.1.");
});

test("any other problem is one of these files", async () => {
  problems = [{ at: "jobs/bills.send", says: "There is no channel called shop." }];
  vigie = "2.4.0";
  expect(await said()).toMatchObject({ code: 1, says: expect.not.stringContaining("needs Vigie") });
  problems = [];
  expect(await said()).toMatchObject({ code: 0 });
});
