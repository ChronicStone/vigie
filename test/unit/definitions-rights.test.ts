/** Who may change what the code defines, and whose it is. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type AppJson, type FilterJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { type Actor } from "../../server/api/http.ts";
import { apply, forget, restore } from "../../server/definitions/apply.ts";
import { changes, needsOf } from "../../server/definitions/changes.ts";
import { definitionsOf } from "../../server/definitions/store.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { db } from "../../server/state/db.ts";
import { app as says } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const actor = (...rights: Permission[]): Actor => ({ id: "ada", name: "Ada", through: "api", access: { principal: localAccess().principal, allowances: [{ project: null, environments: null, permissions: new Set<Permission>(["telemetry:read", ...rights]) }] } }) as Actor;
const app = says({ entities: { order: { ids: ["order.id"] } }, alerts: { quiet: { on: { key: "job:orders.pay" }, measure: "count", when: { below: 1 }, over: "1h" } } });
const owners = () => definitionsOf(DEFAULT_PROJECT).owners;

beforeAll(() => startAccounts());
afterAll(() => void db.query("DELETE FROM definitions").run());

test("whoever only reads defines nothing, and takes nothing over", () => {
  expect(() => apply({ app }, actor())).toThrow();
  expect(() => apply({ app }, actor("dashboards:write"))).toThrow();
  apply({ app }, actor("dashboards:write", "alerts:write"));
  const { version } = definitionsOf(DEFAULT_PROJECT);
  // It says the same, so nothing changes but whose it is, and that decides who may remove it.
  expect(() => apply({ app, part: "api" }, actor())).toThrow();
  expect(() => apply({ app, part: "api" }, actor("dashboards:write"))).toThrow();
  expect(owners()).toEqual({});
  apply({ app, part: "api" }, actor("dashboards:write", "alerts:write"));
  expect(owners()).toMatchObject({ "alerts/quiet": ["api"], "entities/order": ["api"] });
  expect(() => restore(version, actor())).toThrow();
  expect(() => forget("api", actor())).toThrow();
  expect(owners()).toMatchObject({ "alerts/quiet": ["api"] });
});

test("SQL that nobody allowed yet takes the right to write it, and naming someone takes the right to know who people are", () => {
  const writer = actor("dashboards:write", "alerts:write");
  const [allowed, knows] = [actor("dashboards:write", "alerts:write", "personal-data:read", "sql:run"), actor("dashboards:write", "alerts:write", "personal-data:read")];
  // The SDK writes no SQL. Whoever sends the JSON by hand is held to the same.
  const paid = (title: string, sender: string) => says({ screens: { home: [{ title, ask: { from: "logs", where: [{ $sql: { texts: ["", " = ", ""], holes: [{ field: "service" }, { value: sender }] } }], measure: "count" } }] } });
  const takes = (sent: AppJson) => changes(definitionsOf(DEFAULT_PROJECT).app, sent).find(({ at, does }) => does !== "remove" && !at.startsWith("entities/"))?.needs;
  expect(takes(paid("Paid", "shop"))).toEqual(["dashboards:write", "sql:run"]);
  expect(() => apply({ app: paid("Paid", "shop"), part: "api" }, writer)).toThrow();
  apply({ app: paid("Paid", "shop"), part: "api" }, allowed);
  const { version } = definitionsOf(DEFAULT_PROJECT);
  // Another title leaves the SQL as it was allowed. Another text is another question.
  apply({ app: paid("Orders paid", "shop"), part: "api" }, writer);
  expect(() => apply({ app: paid("Orders paid", "till"), part: "api" }, writer)).toThrow();
  // An alert on one person, in what it watches, in its condition or in what it is compared with.
  const about = (says_: { only?: FilterJson; where?: FilterJson; others?: FilterJson }) => says({ alerts: { hers: { on: { key: "all:requests", ...(says_.only && { only: says_.only }) }, ...(says_.where && { where: says_.where }), measure: "count", when: { above: 10, ...(says_.others && { than: { others: says_.others } }) }, over: "1h" } } });
  for (const one of [{ only: { user: "ada" } }, { where: { user: "ada" } }, { others: { user: "ada" } }]) {
    expect(takes(about(one))).toEqual(["alerts:write", "personal-data:read"]);
    expect(() => apply({ app: about(one), part: "api" }, writer)).toThrow();
  }
  apply({ app: about({ where: { user: "ada" } }), part: "api" }, knows);
  // Going back to SQL that is no longer in use is writing it again.
  expect(() => restore(version, knows)).toThrow();
  restore(version, allowed);
});

test("what V1 defined, and whose it was, leaves without a right: nothing of it is in use", () => {
  expect(needsOf(app, "signals/checkout.time")).toEqual([]);
  expect(needsOf(app, "alerts/quiet")).toEqual(["alerts:write"]);
});
