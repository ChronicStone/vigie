import { expect, test } from "bun:test";
import { notSeen } from "../../server/mcp/releases.ts";
import { db } from "../../server/state/db.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25);
const declare = (version: string, service: string, at: number) => db.query("INSERT INTO deployments (project_id, service, version, environment, at, declared_by) VALUES ('default', ?, ?, 'NOTSEEN', ?, 'deploy')").run(service, version, at);

test("a release that went out before the oldest line says nothing by its silence", () => {
  for (const service of ["api", "worker"]) declare("old", service, NOW - 40 * DAY);
  declare("heard", "api", NOW - 10 * DAY);
  declare("stuck", "api", NOW - DAY);
  const said = notSeen("NOTSEEN", [{ version: "heard", first: NOW - 10 * DAY }], NOW).map(({ version, service, state }) => ({ version, service, state }));
  expect(said).toEqual([{ version: "stuck", service: "api", state: "not seen" }, { version: "old", service: expect.stringMatching(/^(api, worker|worker, api)$/), state: "replaced" }]);
  // Nothing at all was heard: then every silence is one.
  expect(notSeen("NOTSEEN", [], NOW).map(({ state }) => state)).toEqual(["not seen", "not seen", "not seen"]);
});
