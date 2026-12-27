import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../../server/config.ts";
import { forgetRefused, refusedSoFar } from "../../server/ingest/pipeline.ts";

test("rows the store refused go after 30 days, as other events do", () => {
  const path = join(config.dataDir, "refused.ndjson");
  const now = Date.parse("2026-12-25T00:00:00Z");
  const line = (at: string) => JSON.stringify({ at, table: "logs", why: "out of range", row: "{}" });
  writeFileSync(path, `${line("2026-10-01T00:00:00.000Z")}\n${line("2026-12-20T00:00:00.000Z")}\n`);
  writeFileSync(`${path}.old`, `${line("2026-09-01T00:00:00.000Z")}\n`);
  forgetRefused(now);
  expect(readFileSync(path, "utf8")).toBe(`${line("2026-12-20T00:00:00.000Z")}\n`);
  expect(existsSync(`${path}.old`)).toBe(false);
  forgetRefused(now + 60 * 86_400_000);
  expect(existsSync(path)).toBe(false);
});

test("they are counted by what was wrong, with those the store only counted, and without what was in them", async () => {
  const path = join(config.dataDir, "refused.ndjson");
  const at = (day: number) => `2026-12-${day}T00:00:00.000Z`;
  const line = (day: number, code: number, what: object) => `${JSON.stringify({ at: at(day), table: "logs", why: `Code: ${code}. DB::Exception: secret`, ...what })}\n`;
  writeFileSync(path, line(20, 72, { row: '{"Body":"x","rows":9}' }) + line(21, 72, { rows: 7 }) + line(22, 131, { row: "{}" }));
  expect(await refusedSoFar(Date.parse(at(25)))).toEqual([{ table: "logs", code: 131, n: 1, last: Date.parse(at(22)) }, { table: "logs", code: 72, n: 8, last: Date.parse(at(21)) }]);
  rmSync(path);
});
