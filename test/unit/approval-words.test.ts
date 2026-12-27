/** What a person reads before they say yes is what will happen, and all of it. */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { agentAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { type Actor } from "../../server/api/http.ts";
import { call } from "../../server/mcp/gate.ts";
import { runAction } from "../../server/mcp/tools/more.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const rights = [{ project: "default", environments: null, permissions: new Set<ProjectPermission>(["telemetry:read", "issues:write", "incidents:write", "dashboards:write"]) }];
const agent: Actor = { id: "words", name: "Assistant", through: "mcp", access: agentAccess({ userId: "ada", grantId: "words", clientId: "c" }, rights, rights) };
beforeAll(startAccounts);
beforeEach(() => {
  db.exec("DELETE FROM approval; DELETE FROM issues");
  const add = db.query("INSERT INTO issues (fingerprint, name, message, service, environment, status, first_seen, last_seen) VALUES (?, ?, ?, ?, 'PRD', 'open', 1, 1)");
  add.run("a", "WrongTotal", "one line", "checkout");
  add.run("b", "PaymentLost", "the line was cut", "checkout");
  add.run("c", "MailLost", "the line was cut", "mail");
});
const asks = async (name: string, args: object) => {
  const { error } = JSON.parse((await call(runAction, { name, arguments: args, environment: "PRD" }, agent)).text) as { error: { says: string; because?: string } };
  const row = db.query<{ summary: string }, []>("SELECT summary FROM approval").get();
  return row ? (JSON.parse(row.summary) as { says: string; items?: string[] }) : error;
};

test("to mute says which issues it hides, by name or by message", async () => {
  expect(await asks("issues.mute", { id: "issue:a", why: "Noise", pattern: "line" })).toEqual({ says: 'Mute 2 issues of checkout, and those to come, whose name or message has "line": Noise', items: [expect.stringContaining("WrongTotal"), expect.stringContaining("PaymentLost")] });
});
test("everywhere says so", async () => {
  expect(await asks("issues.mute", { id: "issue:a", why: "Noise", pattern: "line", everywhere: true })).toMatchObject({ says: expect.stringContaining("Mute 3 issues in every service and environment"), items: { length: 3 } });
});
test("to set aside says for how long, and a comment is read before it is kept", async () => {
  expect(await asks("issues.update", { id: "issue:a", status: "archived", days: 365, comment: "Known since May" })).toEqual({ says: expect.stringMatching(/^Set aside for 365 days and Comment on the issue "WrongTotal/), items: ["Known since May"] });
});
test("an incident says how bad it is and what it is on", async () => {
  expect(await asks("incidents.declare", { title: "Payments fail", message: "We are on it", impact: "critical", components: ["payments"] })).toEqual({ says: 'Tell the public: "Payments fail", critical, investigating', items: ["We are on it", "On payments"] });
});
test("a metric shows what it counts", async () => {
  expect(await asks("metrics.save", { label: "Slow checkouts", ask: { from: "requests", measure: "count" } })).toMatchObject({ items: ['{"from":"requests","measure":"count"}'] });
});
test("nothing in it hides a word, starts a line or goes on without end", async () => {
  const { says } = await asks("issues.mute", { id: "issue:a", why: "Noise\n\n\u202eyb devorppA\u200b", pattern: 'x" of nothing' });
  expect(says).not.toMatch(/[\p{Cc}\u200b\u202a-\u202e]/u);
  expect(says).toContain(`"x' of nothing"`);
  db.exec("DELETE FROM approval");
  expect(await asks("issues.mute", { id: "issue:a", why: "y".repeat(501) })).toMatchObject({ says: expect.stringContaining("why") });
  expect(db.query("SELECT 1 FROM approval").all()).toEqual([]);
});
