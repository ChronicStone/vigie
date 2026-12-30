import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../../server/config.ts";
import { newerVersion } from "../../server/lib/newest-version.ts";

test("a newer version is known once deploy/update.sh wrote it down, and only while it is newer", () => {
  const file = join(config.dataDir, "newest-version");
  const says = (found: string) => (writeFileSync(file, found), newerVersion("2.9.0"));
  expect(newerVersion("2.9.0")).toBeNull();
  expect([says("2.10.0"), says("3.0.0\n"), says("2.9.0"), says("2.8.9"), says("<b>"), says("")]).toEqual(["2.10.0", "3.0.0", null, null, null, null]);
  rmSync(file);
});
