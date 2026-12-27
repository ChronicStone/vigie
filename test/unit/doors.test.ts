import { expect, test } from "bun:test";
import { Glob } from "bun";
import { isPermission, PERMISSIONS } from "../../server/access/permissions.ts";
import { waysToUse } from "../../server/mcp/tool.ts";
import { ACTIONS } from "../../server/mcp/catalogue/actions.ts";
import { READS } from "../../server/mcp/catalogue/reads.ts";
import { runAction, runTool } from "../../server/mcp/tools/more.ts";
import { TOOLS } from "../../server/mcp.ts";

/** A new screen or tool states its right, or these fail. */

/** The pages visitors read without signing in. */
const OPEN_TO_ALL = ["statusPageFn", "sharedPageFn"];

test("every server function names the right it needs", async () => {
  const found: Record<string, string | undefined> = {};
  for (const file of [...new Glob("web/src/fns/*.ts").scanSync()].toSorted()) {
    for (const [, name, rest] of (await Bun.file(file).text()).matchAll(/export const (\w+) = createServerFn\((.*)/g)) found[name!] = rest!.match(/\.middleware\(\[may\("([^"]+)"\)\]\)/)?.[1];
  }
  expect(Object.keys(found).length).toBeGreaterThan(120);
  expect(Object.keys(found).filter((name) => !isPermission(found[name]))).toEqual(OPEN_TO_ALL);
});

test("a tool that changes something needs more than the right to read, and says what it will change", () => {
  const READ = ["telemetry:read", "sql:run", "app-data:read", "app-data:sql"];
  // These two only pass on the call. The tool that runs is the one that is checked.
  for (const tool of [...TOOLS.filter((each) => each !== runTool && each !== runAction), ...READS, ...ACTIONS]) {
    for (const permission of waysToUse(tool).flat()) {
      if (tool.changes) expect(permission, tool.name).toMatch(/:(write|act)$/);
      else expect(READ, tool.name).toContain(permission);
      expect(PERMISSIONS[permission], tool.name).toBeDefined();
    }
  }
  // A draft is seen by one person, who can take each step back, and who is the one that saves it.
  expect(ACTIONS.filter(({ change }) => !change).map(({ name }) => name)).toEqual(["dashboards.draft"]);
  // A judgement is Vigie's own note, and can be taken back.
  expect(TOOLS.filter(({ changes, change }) => changes && !change).map(({ name }) => name)).toEqual(["judge", "run_action"]);
});
