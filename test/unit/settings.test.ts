import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { can } from "../../server/access/can.ts";
import { reachOf, setReach } from "../../server/access/reach.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import type { AuditLine } from "../../server/api/audit-page.ts";
import { folded } from "../../web/src/settings/audit.ts";
import { wishOf as wish } from "../../server/state/wish.ts";
import { wishOf } from "../../web/src/settings/agent-dialog.tsx";
import { readAccess, whereOf, withRole, writeAccess, type RoleName } from "../../web/src/settings/access.ts";
import { browserOf, left, seen } from "../../web/src/settings/words.ts";
import { upgradedServer } from "../support/v1-server.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOON = new Date(2026, 11, 25, 12).getTime();

describe("the access of a person, as the form writes it", () => {
  let server: Awaited<ReturnType<typeof upgradedServer>>;
  beforeEach(async () => {
    spyOn(console, "warn").mockImplementation(() => {});
    server = await upgradedServer();
  });
  afterEach(() => server[Symbol.dispose]());

  test("becomes exactly what was saved, and what did not change is not given again", () => {
    const { auth, as, signUp } = server;
    signUp("noor");
    const to = { person: "noor" };
    const viewer = { role: "viewer", project: DEFAULT_PROJECT, environments: ["STG"] };
    setReach(auth, as("ada"), to, [viewer, { role: "responder", project: DEFAULT_PROJECT, environments: ["PRD"] }]);
    const [kept] = reachOf(auth, to);
    expect(can(as("noor").access, "issues:write", { project: DEFAULT_PROJECT, environment: "PRD" })).toBe(true);

    setReach(auth, as("ada"), to, [viewer]);
    expect(reachOf(auth, to)).toEqual([kept!]);
    expect(can(as("noor").access, "issues:write", { project: DEFAULT_PROJECT, environment: "PRD" })).toBe(false);
  });

  test("the last owner cannot give the role away", () => {
    const { auth, as, idOf } = server;
    const ada = { person: idOf("ada") };
    const before = reachOf(auth, ada);
    expect(before).toMatchObject([{ role: "owner", project: null }]);
    expect(() => setReach(auth, as("ada"), ada, [])).toThrow();
    expect(reachOf(auth, ada)).toEqual(before);
  });
});

describe("access, as a person's page shows it and writes it", () => {
  const environments = [{ key: "PRD", label: "prod" }, { key: "STG", label: "staging" }];
  const projects = [{ id: "shop", name: "Shop", environments }, { id: "warehouse", name: "Warehouse", environments: environments.slice(0, 1) }];
  const role = (id: string, rights: number): RoleName => ({ id, name: id, level: "project", permissions: Array.from({ length: rights }, (_, i) => `right ${i}`) });
  const roles = [role("viewer", 1), role("support", 2), role("maintainer", 9)];
  const again = (pieces: Parameters<typeof readAccess>[0]) => writeAccess(readAccess(pieces, projects, roles), projects, roles);

  test("what is read is written back as it was", () => {
    for (const pieces of [
      [],
      [{ role: "viewer", project: null, environments: null }],
      [{ role: "viewer", project: null, environments: ["STG"] }, { role: "maintainer", project: "shop", environments: ["PRD"] }],
      [{ role: "viewer", project: "shop", environments: null }],
      [{ role: "viewer", project: "shop", environments: ["PRD"] }, { role: "maintainer", project: "shop", environments: ["STG"] }],
    ]) expect(again(pieces)).toEqual(pieces);
  });

  test("less in one project than everywhere: each project is named, and those to come have none", () => {
    const access = readAccess([{ role: "support", project: null, environments: null }], projects, roles);
    expect(writeAccess({ ...access, in: { ...access.in, warehouse: {} } }, projects, roles)).toEqual([{ role: "support", project: "shop", environments: null }]);
    expect(writeAccess({ ...access, in: { ...access.in, warehouse: { PRD: "viewer" } } }, projects, roles)).toEqual([{ role: "support", project: "shop", environments: null }, { role: "viewer", project: "warehouse", environments: null }]);
  });

  test("another role stays in the same places", () => {
    const access = readAccess([{ role: "viewer", project: "shop", environments: ["PRD"] }], projects, roles);
    expect(writeAccess(withRole(access, "maintainer"), projects, roles)).toEqual([{ role: "maintainer", project: "shop", environments: ["PRD"] }]);
  });

  test("a place is said in the words of the project", () => {
    const held: Record<string, string>[] = [{}, { PRD: "viewer" }, { PRD: "viewer", STG: "viewer" }];
    expect(held.map((one) => whereOf(one, environments))).toEqual(["None", "Prod", "Every environment"]);
  });
});

test("in the audit log, the same thing done several times in a row is one line", () => {
  const line = (id: number, minutes: number, more: Partial<AuditLine> = {}): AuditLine => ({ id, at: NOON - minutes * MINUTE, by: "person", who: "Ada", actor: "ada", did: "Changed an alert", to: "A worker is busy", where: "prod", result: "done", ...more });
  const lines = [line(9, 0), line(8, 1), line(7, 1), line(6, 2, { to: "Checkout fails" }), line(5, 3), line(4, 30), line(3, 31, { result: "refused" })];
  expect(folded(lines).map(({ line: { id }, times }) => [id, times.length])).toEqual([[9, 3], [6, 1], [5, 1], [4, 1], [3, 1]]);
});

test("times are said the way people say them", () => {
  expect([null, NOON, NOON - 12 * MINUTE, NOON - 3 * HOUR, NOON - 20 * HOUR, NOON - 72 * HOUR].map((at) => seen(at, NOON))).toEqual(["Never", "Now", "12 min ago", "3 h ago", "Yesterday", "22 Dec"]);
  expect([NOON - 1, NOON + 8 * MINUTE, NOON + 5 * HOUR, NOON + 78 * 24 * HOUR].map((at) => left(at, NOON))).toEqual(["Ended", "8 min", "5 h", "78 days"]);
});

test("a browser is named, another program keeps its own name", () => {
  expect(browserOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")).toBe("Chrome, macOS");
  expect(browserOf("curl/8.7.1")).toBe("curl");
  expect(browserOf(null)).toBe("Unknown");
});

test("what an agent wants is said without its reason, which has a line of its own", () => {
  const why = "Parcelo answers again";
  expect(wishOf({ change: { says: `Requeue 14 jobs: ${why}` }, arguments: { why } })).toBe("Requeue 14 jobs");
  expect(wishOf({ change: { says: "Delete the alert: search" }, arguments: { id: "a1" } })).toBe("Delete the alert: search");
  // Home and its own page say the reason beside it, and whole.
  expect(wish({ change: { says: `Requeue 14 jobs: ${why}` }, arguments: { why } })).toEqual({ says: "Requeue 14 jobs", why });
});
