import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { whileAsked } from "../../server/access/asking.ts";
import { agentAccess, localAccess, personAccess } from "../../server/access/can.ts";
import { exportAudit } from "../../server/api/audit.ts";
import { addressOf, proxiesNamed, visitorAt } from "../../server/lib/address.ts";
import { audit, auditPage, auditStranger, auditVigie, changed, type Comer, everyAudit, forgetAudit } from "../../server/state/audit.ts";
import { forwardAudit, forwardedUpTo } from "../../server/state/audit-forward.ts";
import { db } from "../../server/state/db.ts";

const ada: Comer = { name: "Ada", through: "app", access: personAccess({ userId: "ada" }, []) };
const helper: Comer = { name: "Helper", through: "mcp", access: agentAccess({ userId: "ada", grantId: "g1", clientId: "c1" }, [], []) };
beforeEach(() => void db.exec("DELETE FROM audit_event; DELETE FROM settings WHERE key = 'audit.sent'"));
const actions = (filter = {}) => auditPage(filter).rows.map(({ action }) => action);

describe("a line of the audit log", () => {
  test("says who, for whom, where, on what, and from which request", () => {
    whileAsked({ id: "r1", ip: "203.0.113.9", userAgent: "Browser" }, () => audit(helper, "Resolved an issue", { permission: "issues:write", at: { project: "shop", environment: "PRD" }, target: { type: "issue", id: "f1", name: "Refused" } }));
    expect(auditPage({}).rows).toEqual([
      { id: expect.any(Number), at: expect.any(Number), actor_type: "agent", actor_id: "g1", actor_name: "Helper", on_behalf_of: "ada", door: "mcp", action: "Resolved an issue", permission: "issues:write", project_id: "shop", environment: "PRD", target_type: "issue", target_id: "f1", target_name: "Refused", changes: null, result: "done", reason: null, ip: "203.0.113.9", user_agent: "Browser", request_id: "r1" },
    ]);
  });

  test("tells people, Vigie and strangers apart", () => {
    audit({ name: "You", through: "app", access: localAccess() }, "Saved");
    auditVigie("Forgot old rows");
    auditStranger("someone@example.com", "Tried to sign in", { result: "failed" });
    expect(auditPage({}).rows.map(({ actor_type, result }) => [actor_type, result])).toEqual([["unknown", "failed"], ["system", "done"], ["person", "done"]]);
  });

  test("keeps what changed, and never a secret", () => {
    expect(changed({ name: "Late", paused: 0, rule: { above: 1 } }, { name: "Late", paused: 1, rule: { above: 2 } })).toEqual({ paused: { before: 0, after: 1 }, rule: { before: '{"above":1}', after: '{"above":2}' } });
    expect(changed({ password: "before-1" }, { password: "after-2", name: undefined })).toEqual({ password: { before: "[REDACTED]", after: "[REDACTED]" } });
  });
});

describe("reading it", () => {
  test("finds a person's rows with their agents', and searches words as they are typed", () => {
    audit(ada, "Paused alert", { target: { type: "alert", name: "100% late" } });
    audit(helper, "Resolved an issue");
    audit({ ...ada, name: "Bo", access: personAccess({ userId: "bo" }, []) }, "Paused alert", { target: { type: "alert", name: "1000 late" }, result: "refused" });
    expect(actions({ actor: "ada" })).toEqual(["Resolved an issue", "Paused alert"]);
    expect(actions({ text: "100%" })).toEqual(["Paused alert"]);
    expect(auditPage({ result: "refused" }).rows.map(({ actor_name }) => actor_name)).toEqual(["Bo"]);
  });

  test("goes page by page without missing or repeating a row", () => {
    for (let n = 0; n < 1201; n++) audit(ada, `Did ${n}`);
    const first = auditPage({ limit: 2 });
    expect(first.rows.map(({ action }) => action)).toEqual(["Did 1200", "Did 1199"]);
    audit(ada, "Came later");
    expect(auditPage({ limit: 2, before: first.next! }).rows.map(({ action }) => action)).toEqual(["Did 1198", "Did 1197"]);
    expect(new Set([...everyAudit({ to: Date.now() })].map(({ id }) => id)).size).toBe(1202);
  });

  test("exports to a spreadsheet and to a program", async () => {
    audit(ada, "Renamed", { target: { type: "dashboard", name: '=SUM(A1), "all"' }, changes: { title: { before: "a", after: "b" } } });
    const csv = await exportAudit({}, "csv").text();
    const [head, line, end] = csv.split("\r\n");
    expect(head).toStartWith("at,actor_type,actor_name");
    expect(line).toContain(`"'=SUM(A1), ""all"""`);
    expect(end).toBe("");
    const response = exportAudit({}, "jsonl");
    expect(response.headers.get("content-disposition")).toMatch(/vigie-audit-\d{4}-\d\d-\d\d\.jsonl/);
    expect(JSON.parse(await response.text())).toMatchObject({ actor_name: "Ada", changes: { title: { before: "a", after: "b" } } });
  });
});

describe("sending it elsewhere", () => {
  let received: { ids: number[]; headers: Headers }[] = [];
  let answers = 200;
  const archive = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(request) {
      if (answers === 200) received.push({ ids: (await request.text()).trim().split("\n").map((line) => (JSON.parse(line) as { id: number }).id), headers: request.headers });
      return new Response(null, { status: answers });
    },
  });
  const destination = { url: archive.url.href, secret: "a-secret" };
  afterEach(() => {
    received = [];
    answers = 200;
  });

  test("starts from now, goes in order and is signed", async () => {
    audit(ada, "Before it was set up");
    forwardedUpTo();
    for (let n = 0; n < 250; n++) audit(ada, `Did ${n}`);
    expect(await forwardAudit(destination)).toBe(250);
    const ids = received.flatMap((batch) => batch.ids);
    expect(ids).toEqual(ids.toSorted((a, b) => a - b));
    expect(received.map((batch) => batch.ids.length)).toEqual([200, 50]);
    expect(received[0]!.headers.get("webhook-signature")).toStartWith("v1,");
    expect(await forwardAudit(destination)).toBe(0);
  });

  test("keeps what the other side did not take, even past its age", async () => {
    forwardedUpTo();
    audit(ada, "Waiting");
    answers = 503;
    await expect(forwardAudit(destination)).rejects.toThrow("503");
    expect(forgetAudit(Date.now() + 1, forwardedUpTo())).toBe(0);
    answers = 200;
    expect(await forwardAudit(destination)).toBe(1);
    expect(forgetAudit(Date.now() + 1, forwardedUpTo())).toBe(1);
  });
});

test("a visitor's address comes from proxies we know, and from nobody else", () => {
  const ours = proxiesNamed("10.0.0.0/8, 192.168.1.4, fd00::/8");
  expect(addressOf("203.0.113.9", "198.51.100.1", ours)).toBe("203.0.113.9");
  expect(addressOf("::ffff:10.1.2.3", "1.2.3.4, 203.0.113.9", ours)).toBe("203.0.113.9");
  expect(addressOf("10.1.2.3", "203.0.113.9, 192.168.1.4", ours)).toBe("203.0.113.9");
  // Two proxies, one behind the other, and a visitor who writes the header too.
  expect(addressOf("10.1.2.3", "1.2.3.4, 203.0.113.9, 192.168.1.4", ours)).toBe("203.0.113.9");
  expect(addressOf("10.1.2.3", null, ours)).toBe("10.1.2.3");
  expect(addressOf("10.1.2.3", "unknown", ours)).toBe("10.1.2.3");
  expect(addressOf(null, "1.2.3.4", ours)).toBeNull();
  for (const wrong of ["10.0.0", "my proxy", "my-proxy/8"]) expect(() => proxiesNamed(wrong)).toThrow(wrong);
});

test("a proxy known by its name is followed to its next address", async () => {
  let addresses: string[] = [];
  let why = "ENOTFOUND";
  const ours = proxiesNamed("vigie-proxy, 10.9.9.9", async () => (addresses.length ? addresses : Promise.reject(Object.assign(new Error(why), { code: why }))));
  const from = (peer: string) => addressOf(peer, "203.0.113.9", ours);
  await ours.look();
  expect(from("172.18.0.4")).toBe("172.18.0.4");
  addresses = ["172.18.0.4"];
  await ours.look();
  expect([from("172.18.0.4"), from("10.9.9.9"), from("172.18.0.5")]).toEqual(["203.0.113.9", "203.0.113.9", "172.18.0.5"]);
  addresses = ["172.18.0.5"];
  await ours.look();
  expect([from("172.18.0.4"), from("172.18.0.5")]).toEqual(["172.18.0.4", "203.0.113.9"]);
  [addresses, why] = [[], "EAI_AGAIN"];
  await ours.look();
  expect(from("172.18.0.5")).toBe("203.0.113.9");
  why = "ENOTFOUND";
  await ours.look();
  expect(from("172.18.0.5")).toBe("172.18.0.5");
});

test("one line of IPv6 is one visitor, however its address is written", () => {
  const line = "2001:db8:0:1::/64";
  for (const address of ["2001:db8:0:1::", "2001:DB8:0:1::9", "2001:0db8:0000:0001:a:b:c:d", "2001:db8:0:1:0:0:1.2.3.4"]) expect(visitorAt(address)).toBe(line);
  expect([visitorAt("2001:db8::1"), visitorAt("::1"), visitorAt("192.0.2.1"), visitorAt(null)]).toEqual(["2001:db8:0:0::/64", "0:0:0:0::/64", "192.0.2.1", ""]);
});
