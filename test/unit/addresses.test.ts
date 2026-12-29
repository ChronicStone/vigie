import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { createAlert, deleteAlert, pauseAlert, updateAlert } from "../../server/api/reliability.ts";
import { type Actor } from "../../server/api/http.ts";
import { alertPage } from "../../server/api/alerts.ts";
import { checkMonitorUrl } from "../../server/lib/checked-url.ts";
import { createMonitor, probe, runCheck } from "../../server/api/uptime.ts";
import { type Address, minutesFailing, minutesFailingBetween, type Monitor, pairAddresses } from "../../server/state/addresses.ts";
import { type AppJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { syncCodeAlerts } from "../../server/alerts.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { keep } from "../../server/definitions/store.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { owner } from "../support/new-server.ts";

/** An address Vigie asks, and the alert it has. A small site stands in for the shop. */
const MIN = 60_000;
const actor: Actor = { ...owner, id: "ada", through: "app" };
let answer = { status: 200, body: "<h1>Lamps</h1><button>Add to cart</button>" };
const site = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(answer.body, { status: answer.status }) });
const url = `http://127.0.0.1:${site.port}/`;
afterAll(() => {
  void site.stop();
  for (const table of ["definitions", "alerts", "monitors", "monitor_checks"]) db.query(`DELETE FROM ${table}`).run();
  db.query("DELETE FROM incidents WHERE alert_id = 'shop'").run();
});

const rowOf = (id: string) => db.query<Monitor, [string]>("SELECT * FROM monitors WHERE id = ?").get(id);
const ruleOf = (id: string) => JSON.parse(db.query<{ rule: string }, [string]>("SELECT rule FROM alerts WHERE id = ?").get(id)!.rule) as AlertRule & { when: Address };
const rule = (good: Address["good"], more: Partial<Address> = {}): AlertRule => ({ when: { source: "address", url, good, ...more }, above: 2, unit: "min", window: "1m" });
const watch = (good: Address["good"], name = "Shop does not answer") => createAlert({ name, family: "Address", rule: rule(good) }, actor).id;

beforeEach(() => {
  for (const table of ["alerts", "monitors", "monitor_checks", "monitor_outages"]) db.exec(`DELETE FROM ${table}`);
  answer = { status: 200, body: "<h1>Lamps</h1><button>Add to cart</button>" };
});

describe("an address and its alert", () => {
  test("are made together, and the address keeps a plain name for the status page", () => {
    const id = watch({ status: 200, within: 5000 });
    expect(rowOf(id)).toMatchObject({ name: "Shop", url, expect: 200, managed_in: "app", paused: 0 });
    const { id: old } = createMonitor({ name: "Blog", url }, actor);
    pairAddresses();
    expect(rowOf(old)!.name).toBe("Blog");
    expect(ruleOf(old).when).toMatchObject({ source: "address", url, monitor: old });
  });

  test("change, stop and go together", () => {
    const id = watch({ status: 200 });
    updateAlert({ id, rule: rule({ contains: "Add to cart" }, { every: 5 }) }, actor);
    expect(rowOf(id)).toMatchObject({ expect: null, good: JSON.stringify({ contains: "Add to cart", every: 5 }) });
    pauseAlert({ id, paused: true }, actor);
    expect(rowOf(id)!.paused).toBe(1);
    deleteAlert(id, actor);
    expect(rowOf(id)).toBeNull();
  });

  test("one written in code is changed in the code", () => {
    db.query("INSERT INTO monitors (id, name, url, expect, managed_in) VALUES ('shop', 'Shop', ?, 200, 'code')").run(url);
    pairAddresses();
    expect(ruleOf("address-shop").when).toEqual({ source: "address", url, monitor: "shop", good: { status: 200 } });
    expect(() => updateAlert({ id: "address-shop", rule: rule({ status: 500 }) }, actor)).toThrow("written in code");
    expect(() => deleteAlert("address-shop", actor)).toThrow("written in code");
    // How long it may fail is about the alert: that one is kept.
    updateAlert({ id: "address-shop", rule: { ...ruleOf("address-shop"), above: 10 } }, actor);
    expect(ruleOf("address-shop").above).toBe(10);
  });

  test("one the app defines has the name of its alert, and takes over what an earlier Vigie made", () => {
    const code = (alerts: AppJson["alerts"]) => { keep(DEFAULT_PROJECT, { app: app({ alerts }), places: {}, by: "Ada", note: "" }); syncCodeAlerts(); };
    const on = { key: "address:https://shop.example/health", check: { every: "5m", status: 200, body: "ok", within: "2s" } } as const;
    // As version 1 had it: an address of the code, the alert Vigie made of it, and what happened.
    db.query("INSERT INTO monitors (id, name, url, expect, managed_in) VALUES ('shop', 'Shop', 'https://shop.example/health', 200, 'code')").run();
    pairAddresses();
    db.query("INSERT INTO incidents (alert_id, started, ended, peak) VALUES ('address-shop', 1, 2, 3)").run();
    db.query("INSERT INTO monitor_checks (monitor_id, at, ok, ms) VALUES ('shop', 1, 1, 20)").run();
    code({ shop: { label: "Shop does not answer", on, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "15m", notify: ["ops"] }, promise: { on, measure: { share: { outcome: "succeeded" } }, when: { keep: 99.9 }, over: "30d" } });
    const ids = () => db.query<{ id: string }, []>("SELECT id FROM alerts ORDER BY id").all().map(({ id }) => id);
    expect(ids()).toEqual(["promise", "shop"]);
    expect(ruleOf("shop")).toMatchObject({ when: { source: "address", url: "https://shop.example/health", monitor: "shop", every: 5, good: { status: 200, within: 2000, contains: "ok" } }, above: 2, notify: ["ops"] });
    expect(rowOf("shop")).toMatchObject({ name: "Shop", managed_in: "code", expect: 200 });
    expect(db.query("SELECT alert_id FROM incidents WHERE alert_id LIKE '%shop'").all()).toEqual([{ alert_id: "shop" }]);
    expect(db.query("SELECT count(*) AS n FROM monitor_checks").get()).toEqual({ n: 1 });
    // Twice changes nothing.
    const before = ruleOf("shop");
    syncCodeAlerts();
    expect([ids(), ruleOf("shop")]).toEqual([["promise", "shop"], before]);
    // Only a promise is left: it is still asked, and nobody asked to be told each time.
    code({ promise: { on, measure: { share: { outcome: "succeeded" } }, when: { keep: 99.9 }, over: "30d" } });
    expect(ids()).toEqual(["promise"]);
    expect(rowOf("promise")).toMatchObject({ url: "https://shop.example/health", managed_in: "code" });
    code({});
    expect([ids(), db.query("SELECT id FROM monitors").all()]).toEqual([[], []]);
    expect(reviewed(app({ alerts: { cloud: { on: { key: "address:http://169.254.169.254/" }, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "3m" } } }))).toEqual([{ at: "alerts/cloud.on", says: "This address is not allowed." }]);
  });

  test("an address of the cloud itself is refused, by its number and by a name that leads to it", async () => {
    expect(() => createAlert({ name: "Keys", family: "Address", rule: { ...rule({}), when: { source: "address", url: "http://169.254.169.254/latest/meta-data" } } }, actor)).toThrow("not allowed");
    for (const host of ["[::ffff:169.254.169.254]", "[64:ff9b::169.254.169.254]", "[fd00:ec2::254]", "2852039166", "0xa9.254.169.254", "100.100.100.200", "metadata.google.internal", "metadata.google.internal."]) expect(() => checkMonitorUrl(`http://${host}/`, true), host).toThrow("not allowed");
    expect(await probe({ url: "http://[::ffff:169.254.169.254]/", good: {}, allowPrivate: true })).toMatchObject({ ok: false, status: null, error: "This address is not allowed" });
    for (const host of ["127.0.0.1", "10.0.0.4", "[::1]"]) {
      expect(() => checkMonitorUrl(`http://${host}/`), host).toThrow("Only an owner");
      expect(checkMonitorUrl(`http://${host}/`, true)).toBe(`http://${host}/`);
    }
    expect(checkMonitorUrl("http://shop.example/")).toBe("http://shop.example/");
  });
});

describe("a good answer", () => {
  test("has the status, the words and the speed that were asked", async () => {
    expect(await probe({ url, good: { status: 200, contains: "Add to cart", within: 5000 }, allowPrivate: true })).toMatchObject({ ok: true, status: 200, page: true, error: null });
    expect(await probe({ url, good: { contains: "Sold out" }, allowPrivate: true })).toMatchObject({ ok: false, page: false, error: 'The page does not say "Sold out"' });
    expect(await probe({ url, good: { status: 204 }, allowPrivate: true })).toMatchObject({ ok: false, error: "Answered 200" });
    answer.status = 503;
    expect(await probe({ url, good: {}, allowPrivate: true })).toMatchObject({ ok: false, error: "Answered 503" });
    // A port of our own that nobody listens on any more: any fixed one can be somebody's.
    const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const nobody = gone.url.href;
    await gone.stop(true);
    expect(await probe({ url: nobody, good: {}, allowPrivate: true })).toMatchObject({ ok: false, status: null, error: "Could not connect" });
  });

  test("the alert counts the minutes without one, and says nothing when nobody asked", async () => {
    const id = watch({ status: 200 });
    const { when } = ruleOf(id);
    const now = Date.now();
    expect(minutesFailing(id, when, now)).toBeNull();
    await runCheck(rowOf(id)!, now - 4 * MIN);
    expect(minutesFailing(id, when, now)).toBe(0);
    answer.status = 500;
    for (const ago of [3, 2, 1, 0]) await runCheck(rowOf(id)!, now - ago * MIN);
    expect(minutesFailing(id, when, now)).toBe(3);
    expect(rowOf(id)).toMatchObject({ state: "down", last_error: "Answered 500" });
    expect(minutesFailingBetween(id, when, { from: now - 5 * MIN, to: now, step: 60 }).map(({ v }) => v)).toEqual([0, 0, 1, 2, 3]);
    answer.status = 200;
    await runCheck(rowOf(id)!, now + MIN);
    expect(minutesFailing(id, when, now + MIN)).toBe(0);
    expect(minutesFailing(id, when, now + 30 * MIN)).toBeNull();
    expect(db.query("SELECT started, ended FROM monitor_outages").all()).toEqual([{ started: now - 3 * MIN, ended: now + MIN }]);
  });

  test.each(["the page", "the code"])("asked every five minutes, one bad answer tells nobody and the second one does: made in %s", async (made) => {
    const id = made === "the page" ? watch({ status: 200 }) : "shop";
    if (made === "the page") updateAlert({ id, rule: rule({ status: 200 }, { every: 5 }) }, actor);
    else {
      keep(DEFAULT_PROJECT, { app: app({ alerts: { shop: { on: { key: `address:${url}`, check: { every: "5m", status: 200 } }, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "15m" } } }), places: {}, by: "Ada", note: "" });
      syncCodeAlerts();
      db.query("UPDATE monitors SET allow_private = 1").run();
    }
    const { when, above } = ruleOf(id);
    const now = Date.now();
    await runCheck(rowOf(id)!, now - 5 * MIN);
    answer.status = 500;
    await runCheck(rowOf(id)!, now);
    for (const after of [0, 2.2, 4.9]) expect(minutesFailing(id, when, now + after * MIN)!).toBeLessThanOrEqual(above!);
    await runCheck(rowOf(id)!, now + 5 * MIN);
    expect(minutesFailing(id, when, now + 5 * MIN)!).toBeGreaterThan(above!);
  });

  test("the page of the alert shows what the last check found", async () => {
    const id = watch({ status: 200, contains: "Add to cart" });
    await runCheck(rowOf(id)!);
    const page = await alertPage({ id });
    expect(page).toMatchObject({ kind: "browser", only: `127.0.0.1:${site.port}`, sort: "address", against: { goal: 2, unit: "min" }, address: { inCode: false, found: { status: 200, page: true } } });
  });
});
