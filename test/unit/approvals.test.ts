import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { agentAccess, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { ask, approval, approvalsWaiting, type Asked, decide, decideInWindow, dropApprovals, forgetApprovals, mustAsk } from "../../server/state/approvals.ts";
import { auditPage, type Comer } from "../../server/state/audit.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Ada's assistant wants to change something. */
beforeAll(startAccounts);
beforeEach(() => void db.exec("DELETE FROM approval; DELETE FROM audit_event"));

const rights = [{ project: "default", environments: null, permissions: new Set<ProjectPermission>(["telemetry:read", "issues:write", "tasks:act"]) }];
const person = (userId: string): Comer => ({ name: userId, through: "app", access: personAccess({ userId }, rights) });
const agent = (grantId: string, userId = "ada"): Comer => ({ name: "Assistant", through: "mcp", access: agentAccess({ userId, grantId, clientId: "c" }, rights, rights) });
const ada = person("ada");
const assistant = agent("g1");
const MINUTE = 60_000;

const resolve = (over: Partial<Asked> = {}): Asked => ({ tool: "resolve_issue", arguments: { fp: "f1", note: "Fixed" }, permission: "issues:write", place: { project: "default", environment: "STG" }, change: { says: "Resolve Card refused" }, ...over });
const waiting = (verdict: ReturnType<typeof ask>) => {
  if (verdict.is !== "waiting") throw new Error(`Expected to wait, got ${verdict.is}`);
  return verdict;
};

test("only an agent has to ask", () => {
  expect([assistant, ada, owner].map(({ access }) => mustAsk(access))).toEqual([true, false, false]);
});

describe("a yes", () => {
  test("lets that change through once, however its arguments are ordered", () => {
    const { id } = waiting(ask(assistant, resolve()));
    expect(waiting(ask(assistant, resolve())).id).toBe(id);
    expect(approvalsWaiting(ada)).toMatchObject([{ id, tool: "resolve_issue", change: { says: "Resolve Card refused" }, place: { environment: "STG" }, status: "waiting" }]);
    decide({ id, yes: true }, ada);
    expect(approvalsWaiting(ada)).toEqual([]);
    expect(ask(assistant, resolve({ arguments: { note: "Fixed", fp: "f1" } }))).toEqual({ is: "approved" });
    expect(waiting(ask(assistant, resolve())).id).not.toBe(id);
    expect(auditPage({}).rows.map(({ action, on_behalf_of }) => [action, on_behalf_of])).toEqual([["Asked to make a change", "ada"], ["Approved an agent's change", null], ["Asked to make a change", "ada"]]);
  });

  test("is not for other arguments, another place, another tool or another agent", () => {
    decide({ id: waiting(ask(assistant, resolve())).id, yes: true }, ada);
    for (const other of [resolve({ arguments: { fp: "f2", note: "Fixed" } }), resolve({ place: { project: "default", environment: "PRD" } }), resolve({ tool: "archive_issue" })]) expect(ask(assistant, other).is).toBe("waiting");
    expect(ask(agent("g2"), resolve()).is).toBe("waiting");
    expect(ask(assistant, resolve()).is).toBe("approved");
  });

  test("lasts ten minutes from the answer, and a request ten minutes from asking", () => {
    const now = Date.now();
    const { id } = waiting(ask(assistant, resolve(), now));
    decide({ id, yes: true }, ada, now + 9 * MINUTE);
    expect(waiting(ask(assistant, resolve(), now + 20 * MINUTE)).id).not.toBe(id);
    expect(approval(id, ada, now + 20 * MINUTE).status).toBe("expired");
    const late = waiting(ask(assistant, resolve({ tool: "archive_issue" }), now)).id;
    expect(() => decide({ id: late, yes: true }, ada, now + 11 * MINUTE)).toThrow("too old");
  });
});

test("a no stays a no for that request, and cannot be turned around", () => {
  const { id } = waiting(ask(assistant, resolve()));
  decide({ id, yes: false }, ada);
  expect(ask(assistant, resolve())).toEqual({ is: "refused" });
  expect(() => decide({ id, yes: true }, ada)).toThrow("already answered");
});

describe("who answers", () => {
  test("is the person the agent acts for, and for anyone else there is no request", () => {
    const { id } = waiting(ask(assistant, resolve()));
    for (const other of [person("bo"), owner, assistant]) {
      expect(() => approval(id, other)).toThrow("does not exist");
      expect(() => decide({ id, yes: true }, other)).toThrow("does not exist");
      expect(approvalsWaiting(other)).toEqual([]);
    }
  });

  test("answers in the agent's window, except about a protected environment or a task", () => {
    const here = waiting(ask(assistant, resolve()));
    expect(here.where).toBe("window");
    expect(() => decideInWindow({ id: here.id, yes: true }, agent("g2"))).toThrow("does not exist");
    decideInWindow({ id: here.id, yes: true }, assistant);
    expect(ask(assistant, resolve()).is).toBe("approved");

    for (const strict of [resolve({ place: { project: "default", environment: "PRD" } }), resolve({ permission: "tasks:act" }), resolve({ place: { project: "default", environment: "UNKNOWN" } })]) {
      const { id, where } = waiting(ask(assistant, strict));
      expect(where).toBe("vigie");
      expect(() => decideInWindow({ id, yes: true }, assistant)).toThrow("approved in Vigie");
      decideInWindow({ id, yes: false }, assistant);
      expect(ask(assistant, strict).is).toBe("refused");
    }
  });
});

test("an agent cannot pile up requests, and leaves none behind when it is disconnected", () => {
  for (let n = 0; n < 20; n++) ask(assistant, resolve({ arguments: { n } }));
  expect(() => ask(assistant, resolve())).toThrow("already wait");
  decide({ id: approvalsWaiting(ada)[0]!.id, yes: true }, ada);
  dropApprovals("g1");
  expect(approvalsWaiting(ada)).toEqual([]);
  expect(ask(assistant, resolve({ arguments: { n: 0 } })).is).toBe("waiting");
  expect(forgetApprovals(Date.now() + 8 * 86_400_000)).toBe(21);
});
