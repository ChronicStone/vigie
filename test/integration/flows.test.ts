/** Flows of things and of visits, worked out from what apps already send: requests, jobs, events, pages and clicks. On a real store. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { type AppFlowJson, type AskJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Actor } from "../../server/api/http.ts";
import { flowsLast } from "../../server/api/flows-last.ts";
import { lastOf } from "../../server/api/last.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { visitFile, visitFlows } from "../../server/api/visits.ts";
import { thingFile } from "../../server/api/thing-file.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { keepFlows, vocabularyOf } from "../../server/definitions/flow-lines.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { keep } from "../../server/definitions/store.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { openProcess } from "../../server/mcp/open/process.ts";
import { answer } from "../../server/query/index.ts";
import { FOLLOWING } from "../../server/query/meter.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const MINUTE = 60_000;
const now = Date.now();
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
type Line = Record<string, string | number | undefined>;
const line = (ago: number, trace: string, { service = "api", ...attributes }: Line) => JSON.stringify({ Timestamp: new Date(now - ago * MINUTE).toISOString(), TraceId: trace, ServiceName: service, ServiceVersion: "v1", Environment: "DEV", LogAttributes: Object.fromEntries(Object.entries(attributes).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])) });
const pay = (ago: number, trace: string, id: string, more: Line = {}) => line(ago, trace, { method: "POST", "route.pattern": "/orders/:id/pay", "route.name": "orders.pay", status: 200, "route.params.id": id, ...more });
/** A job that the request put in a queue, or another job. */
const job = (ago: number, trace: string, kind: string, root: string, more: Line = {}) => line(ago, trace, { service: "worker", "task.kind": kind, "task.id": `${kind}-${trace}`, outcome: "succeeded", "cause.trace_id": root, "cause.root_id": root, ...more });
const webhook = (ago: number, trace: string, order: string) => line(ago, trace, { method: "POST", "route.pattern": "/carriers/webhook", "route.name": "carriers.webhook", status: 200, "route.body.orderId": order });
const page = (ago: number, trace: string, route: string, visit: string, clicks: { name: string; at: number; trace?: string }[] = [], more: Line = {}) => line(ago, trace, { service: "web", operation: "page.viewed", "route.pattern": route, "page.view": `${visit}-${ago}`, "page.visit": visit, ...(clicks.length && { "page.clicks": JSON.stringify(clicks) }), ...more });

const order: AppFlowJson = {
  label: "Orders",
  steps: [
    { name: "paid", on: { key: "route:orders.pay" }, id: [{ ref: "route.params.id" }] },
    { name: "invoiced", on: { key: "job:SendInvoice" }, within: "5m" },
    { name: "shipped", on: { key: "job:ShipParcel" }, within: "1h" },
    { name: "delivered", on: { key: "route:carriers.webhook" }, id: [{ ref: "route.body.orderId" }], within: "5d" },
  ],
};
const buying: AppFlowJson = {
  follow: "visit", within: "1h",
  steps: [{ name: "product", on: { key: "page:/products/:slug" } }, { name: "basket", on: { key: "click:Add to basket" } }, { name: "coupon", on: { key: "event:coupon.used" }, optional: true }, { name: "paid", on: { key: "route:orders.pay" } }],
};
const ask = async (question: AskJson, minutes = 600, since?: number) => {
  const told = await reading({ project: HERE.project, environments: null, people: "shown" }, () => answer(question, boundsOf(DEFAULT_PROJECT, { env: "DEV", from: now - minutes * MINUTE, to: now + 1, since }, by)));
  if (told.state !== "measured") return told.state === "failed" ? `${told.problem.at}: ${told.problem.says}` : told.because;
  const { data } = told;
  return data.shape === "one" ? data.value : data.shape === "groups" ? Object.fromEntries(data.groups.map(({ by, value }) => [Object.values(by).join(" "), value])) : data.shape === "rows" ? data.rows : data;
};

const flows = {
  order, buying,
  import: { steps: [{ name: "asked", on: { key: "route:POST /imports" } }, { name: "read", on: { key: "job:ReadFile" } }, { name: "saved", on: { key: "job:SaveRows" } }] } satisfies AppFlowJson,
  reading: { follow: "visit", steps: [{ name: "list", on: { key: "page:/posts" } }, { name: "post", on: { key: "page:/posts/:id" } }] } satisfies AppFlowJson,
  joining: { follow: "user", steps: [{ name: "signed", on: { key: "event:signed.up" } }, { name: "invited", on: { key: "event:invited" } }] } satisfies AppFlowJson,
};
/** Counts the notes "this is worked out" that were written before what they speak of was on the disk: a power cut would leave the note alone. */
async function notedTooEarly(run: () => Promise<unknown>) {
  const real = globalThis.fetch;
  const notes = () => JSON.stringify([db.query("SELECT * FROM flow_kept").all(), db.query("SELECT * FROM flow_day").all()]);
  let [known, isWritten, synced, early] = [notes(), false, 0, 0];
  const look = () => {
    const now = notes();
    if (now !== known && isWritten) early++;
    known = now;
  };
  globalThis.fetch = Object.assign((to: Parameters<typeof fetch>[0], init?: RequestInit) => {
    look();
    const sql = String(init?.body ?? "");
    if (/INSERT INTO flow_(lines|days) /.test(sql)) isWritten = true;
    if (sql === "SYSTEM SYNC FILE CACHE") [isWritten, synced] = [false, synced + 1];
    return real(to, init);
  }, { preconnect: real.preconnect });
  try { await run(); } finally { globalThis.fetch = real; }
  look();
  return { early, isSynced: synced > 0 };
}
/** The same answers, read from the events or from the steps that were written down when they arrived. */
describe.skipIf(!process.env.CLICKHOUSE_URL).each(["read from the events", "written down as events arrive, and before"] as const)("flows, %s", (how) => {
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    expect(reviewed(app({ flows }))).toEqual([]);
    keep(DEFAULT_PROJECT, { app: app({ flows }), places: {}, by: "Ada", note: "" });
    const lines = [
      // 1: all the way. The invoice asks for the parcel, so the parcel only knows the first request by its root.
      pay(300, "r1", "o1"), job(299, "j1", "SendInvoice", "r1"), job(290, "s1", "ShipParcel", "r1", { "cause.trace_id": "j1" }), webhook(100, "w1", "o1"),
      // 2: invoiced and never shipped, for longer than an hour. 3: paid a minute ago.
      pay(200, "r2", "o2"), job(199, "j2", "SendInvoice", "r2"), pay(1, "r3", "o3"),
      // 4: its invoice failed, then went. 5: its invoice failed, and nothing since. 6: delivered, and nobody heard of its parcel.
      pay(250, "r4", "o4"), job(249, "j4", "SendInvoice", "r4", { outcome: "failed", reason: "No VAT number" }), job(247, "j4b", "SendInvoice", "r4"), job(246, "s4", "ShipParcel", "r4"),
      pay(150, "r5", "o5"), job(149, "j5", "SendInvoice", "r5", { outcome: "failed", reason: "No VAT number" }), pay(400, "r6", "o6"), webhook(390, "w6", "o6"),
      // 7: the bank said no first: a payment that failed begins nothing. 8: one of another flow.
      pay(80, "r7", "o7", { status: 500 }), job(70, "x8", "SendInvoice", "nobody"),
      // No step says whose it is: each import is the request that asked for it.
      line(60, "i1", { method: "POST", "route.pattern": "/imports", status: 202 }), job(59, "i2", "ReadFile", "i1"), job(58, "i3", "SaveRows", "i1", { "cause.trace_id": "i2" }), line(50, "i4", { method: "POST", "route.pattern": "/imports", status: 202 }), job(49, "i5", "ReadFile", "i4"),
      // Visits: one buys, by a press whose request has a trace of its own. One leaves after the basket, one looks, one pays without a product.
      page(120, "p1", "/products/:slug", "ana", [{ name: "Add to basket", at: 5_000 }]), page(110, "p2", "/basket", "ana", [{ name: "Pay now", at: 9_000, trace: "p3" }]), pay(109, "p3", "o9"),
      page(120, "q1", "/products/:slug", "bob", [{ name: "Add to basket", at: 60_000 }]), page(100, "u1", "/products/:slug", "cy"), page(95, "v1", "/basket", "dan", [{ name: "Pay now", at: 1, trace: "v2" }]), pay(94, "v2", "o10"),
      // Too late: three hours after the product.
      page(400, "y1", "/products/:slug", "eve", [{ name: "Add to basket", at: 1_000 }]), page(180, "y2", "/basket", "eve", [{ name: "Pay now", at: 1, trace: "y3" }]), pay(179, "y3", "o11"),
      // The bank refuses: the press is there, and no payment.
      page(60, "z1", "/products/:slug", "fay", [{ name: "Add to basket", at: 1_000 }]), page(50, "z2", "/basket", "fay", [{ name: "Pay now", at: 1, trace: "z3" }]), pay(49, "z3", "o12", { status: 502, reason: "BANK_DOWN" }), page(48, "z4", "/help", "fay"),
      line(90, "a", { operation: "signed.up", "user.id": "u1" }), line(80, "b", { operation: "signed.up", "user.id": "u2" }), line(70, "c", { operation: "invited", "user.id": "u2" }),
    ];
    // A week where three in four open a post, and two hours where nearly nobody does. The first of the week began before midnight,
    // alone in its day, and went on after it: nothing more is heard of that day, and what is known of it changes. An hour later
    // it must still be in the eight days that are worked out again, at any time of the day.
    const midnight = (now - (Math.floor(now / 1440 / MINUTE) - 5) * 1440 * MINUTE) / MINUTE + 0.5;
    for (let i = 0; i < 400; i++) {
      const [ago, opens] = i < 319 ? [300 + i * 21, i % 4 !== 0] : i === 319 ? [midnight, true] : [70 + (i - 320), i % 20 === 0];
      lines.push(page(ago, `m${i}`, "/posts", `m${i}`), ...(opens ? [page(ago - 1, `n${i}`, "/posts/:id", `m${i}`)] : []));
    }
    if (how === "read from the events") return void (await insert("logs", lines.join("\n")));
    // Half of them are there when the flows are defined, in no order. The others arrive after.
    await insert("logs", lines.filter((_, i) => i % 2).join("\n"));
    expect(await notedTooEarly(keepFlows)).toEqual({ early: 0, isSynced: true });
    await insert("logs", lines.filter((_, i) => i % 2 === 0).join("\n"));
    // The days that were over are worked out again, an hour after the first time, however slow that was: more was heard of them.
    setSystemTime(Date.now() + 61 * MINUTE);
    try { expect(await notedTooEarly(keepFlows)).toEqual({ early: 0, isSynced: true }); } finally { setSystemTime(); }
    const { "flow:order": orders, "flow:reading": readers } = vocabularyOf(DEFAULT_PROJECT).journeys;
    expect([orders!.kept!.split("#")[0], orders!.closed]).toEqual(["flow:order", undefined]);
    expect((readers!.closed!.to - readers!.closed!.from) / 1440 / MINUTE).toBeWithin(4, 8);
  }, 60_000);
  afterAll(async () => { for (const table of ["definitions", "flow_kept", "flow_day", "settings"]) db.query(`DELETE FROM ${table}`).run(); if (process.env.CLICKHOUSE_URL) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

  const only = { where: [{ id: ["o1", "o2", "o3", "o4", "o5", "o6", "o7"] }] };
  test("each order is where its last step left it", async () => {
    const rows = (await ask({ from: "flow:order", rows: ["id", "step", "state", "why"], ...only } as never)) as { id: string; step: string; state: string; why: string | null }[];
    expect(Object.fromEntries(rows.map(({ id, step, state, why }) => [id, [step, state, why]]))).toEqual({
      o1: ["delivered", "done", null], o2: ["invoiced", "stuck", null], o3: ["paid", "running", null], o4: ["shipped", "running", null], o5: ["paid", "failed", "No VAT number"], o6: ["delivered", "done", null],
    });
  });
  test("it is asked as anything else: by state, over time, how long", async () => {
    expect(await ask({ from: "flow:order", measure: "count", by: ["state"], ...only })).toEqual({ done: 2, running: 2, stuck: 1, failed: 1 });
    expect(await ask({ from: "flow:order", measure: "count", where: [{ state: "stuck" }], by: ["step"] })).toMatchObject({ invoiced: 1 });
    expect(await ask({ from: "flow:order", measure: { max: "duration" }, where: [{ id: "o1" }] })).toBe(200 * MINUTE);
    expect(await ask({ from: "flow:order", measure: { share: { state: "done" } }, ...only })).toBeCloseTo(100 / 3);
    expect(await ask({ from: "flow:order", measure: "count", by: ["service"], ...only })).toEqual({ api: 6 });
    // How many began, and nothing else read.
    expect(await ask({ from: "flow:order", measure: "count" })).toBe(9);
  });
  test("one that began before the period and is not over is under way in it", async () => {
    expect(await ask({ from: "flow:order", measure: "count", where: [{ state: "stuck" }, { id: ["o1", "o2"] }] }, 60)).toBe(0);
    expect(await ask({ from: "flow:order", measure: "count", where: [{ state: "stuck" }, { id: ["o1", "o2"] }] }, 60, now - 600 * MINUTE)).toBe(1);
  });
  test("a flow where no step says whose it is follows what was asked, from its first request", async () => {
    expect(await ask({ from: "flow:import", measure: "count", by: ["step", "state"] })).toEqual({ "saved done": 1, "read running": 1 });
  });

  test("how far each visit went, tied to its requests by the press that asked for them", async () => {
    // The coupon may be left out. Eve came back three hours later. Dan never saw a product.
    expect(await ask({ from: "flow:buying", measure: "count", by: ["reached"] })).toEqual({ paid: 1, basket: 3, product: 1 });
    expect(await ask({ from: "flow:buying", measure: { max: "duration" }, where: [{ reached: "paid" }] })).toBe(11 * MINUTE);
    expect(await ask({ from: "flow:buying", measure: { share: { reached: "paid" } } })).toBe(20);
    // Those who left went to a page, or nowhere. Fay opened the help too, and what failed says more.
    expect(await ask({ from: "flow:buying", measure: "count", by: ["reached", "next", "why"] })).toEqual({ "paid  ": 1, "product closed ": 1, "basket closed ": 1, "basket page:/basket ": 1, "basket route:orders.pay BANK_DOWN": 1 });
    expect(await ask({ from: "flow:buying", measure: "count", where: [{ "at.basket": { above: 0 } }] })).toBe(4);
    expect(await ask({ from: "flow:joining", measure: "count", by: ["reached"] })).toEqual({ signed: 1, invited: 1 });
  });

  test("a week of visits, whether its days were worked out or are followed as it is asked", async () => {
    const week = 8 * 1440;
    expect(await ask({ from: "flow:reading", measure: "count", by: ["reached"] }, week)).toEqual({ post: 244, list: 156 });
    expect(await ask({ from: "flow:reading", measure: "count", by: ["reached", "next"] }, week)).toEqual({ "post ": 244, "list closed": 156 });
    expect(await ask({ from: "flow:reading", measure: { p50: "duration" }, where: [{ reached: "post", service: "web", release: "v1" }] }, week)).toBe(MINUTE);
    expect(await ask({ from: "flow:reading", measure: "count", where: [{ "at.post": { above: 0 } }] }, week)).toBe(244);
    const line = (await ask({ from: "flow:reading", measure: "count", over: "6h" }, week)) as { series: { points: { value: number | null }[] }[] };
    expect(line.series[0]!.points.reduce((sum, { value }) => sum + (value ?? 0), 0)).toBe(400);
  });

  test("the page of visits: the share that goes on, and where the others went", async () => {
    const file = await reading({ project: HERE.project, environments: null, people: "shown" }, () => visitFile({ env: "DEV", id: "buying", from: now - 600 * MINUTE, to: now + 1 }, by));
    expect(file).toMatchObject({ title: "Buying", follow: "visit", within: 60 * MINUTE, began: 5, done: 1, took: 11 * MINUTE, usual: null, issue: null });
    expect(file.steps.map(({ label, reached, share }) => [label, reached, share])).toEqual([["Product", 5, null], ["Basket", 4, 0.8], ["Coupon", 0, 0], ["Paid", 1, 0.25]]);
    expect(file.steps[1]!.left.toSorted((a, b) => a.key.localeCompare(b.key)).map(({ label, why, count }) => [label, why, count])).toEqual([["Closed", "", 1], ["/basket", "", 1], ["POST /orders/:id/pay", "BANK_DOWN", 1]]);
    expect(file.series.began.reduce((sum, n) => sum + n, 0)).toBe(5);
  }, 20_000);
  test("a drop is what is wrong now, beside what is usual", async () => {
    const shown = (from: number) => reading({ project: HERE.project, environments: null, people: "shown" }, () => visitFile({ env: "DEV", id: "reading", from, to: now + 1 }, by));
    const day = await shown(now - 1440 * MINUTE);
    expect(day.steps.map(({ drop }) => drop)).toEqual([false, true]);
    expect(day.steps[1]!.usual).toBeCloseTo(0.75, 1);
    // The last hour alone has nobody whose time is over: some before it are read, for that and nothing else.
    const hour = await shown(now - 30 * MINUTE);
    expect([hour.began, hour.steps[1]!.drop]).toEqual([0, true]);
    // One that has always been so is no drop.
    const all = await reading({ project: HERE.project, environments: null, people: "shown" }, () => visitFlows({ env: "DEV", from: now - 600 * MINUTE, to: now + 1 }, by));
    // The columns of a step add up to the figure over them.
    for (const { steps } of all) expect(steps.map(({ passed }) => passed.reduce((sum, n) => sum + n, 0))).toEqual(steps.map(({ reached }) => reached));
    expect(all.map(({ id, drop }) => [id, drop])).toEqual([["buying", null], ["reading", "Post"], ["joining", null]]);
  }, 20_000);
  test("an agent finds a flow of visits, opens it and may judge it", async () => {
    const here = { actor: by, project: DEFAULT_PROJECT, environment: "DEV", from: now - 600 * MINUTE, to: now + 1, now: now + 1, limit: 20 };
    const [found, opened, dropped] = await reading({ project: HERE.project, environments: null, people: "shown" }, () => Promise.all([findTool.run({ what: "flows" } as never, here), openProcess("buying", here), openProcess("reading", here)]));
    expect(found.data).toContainEqual(expect.objectContaining({ id: "flow:buying", state: "healthy", began: 5, done: 1, reached: "Product 5, Basket 4, Paid 1" }));
    expect(found.data).toContainEqual(expect.objectContaining({ id: "flow:reading", state: "fewer than usual", fewerAt: "Post" }));
    expect(opened).toMatchObject({ title: "Buying", answers: [{ says: "Nothing unusual: 20% finish", proof: ["5 began, 1 finished."] }] });
    expect(dropped.answers[0]!.says).toMatch(/^Far fewer come to "Post" than usual: \d+% instead of \d+%$/);
  }, 20_000);
  test("the pages and an agent follow it: where each one waits, and the way of one of them", async () => {
    const here = { env: "DEV", from: now - 600 * MINUTE, to: now + 1 };
    const said = await reading({ project: HERE.project, environments: null, people: "shown" }, async () => ({
      board: await processBoard(here, by), file: await processFile({ ...here, id: "order" }, by), over: await thingFile({ process: "order", key: "o1", ...here }, by), late: await thingFile({ process: "order", key: "o2", ...here }, by),
      opened: await openProcess("order", { actor: by, project: DEFAULT_PROJECT, environment: "DEV", from: here.from, to: here.to, now: here.to, limit: 20 }),
    }));
    // Visits wait for nothing: they are not on this page.
    expect(said.board.processes.map(({ id, title }) => [id, title])).toEqual([["order", "Orders"], ["import", "Import"]]);
    const waits = Object.fromEntries(said.file.process.steps.map((step) => [step.kind, said.file.steps.find(({ kind }) => kind === step.kind)!.waits.map(({ key, late, state }) => `${key} ${late ? "late" : state}`)]));
    expect(waits).toMatchObject({ invoiced: ["o11 late", "o9 late", "o10 late", "o3 missing", "o5 failed"], shipped: ["o2 late"], delivered: ["o4 missing"] });
    expect(said.over.road!.steps.map(({ to }) => Math.round((now - to) / MINUTE))).toEqual([299, 290, 100]);
    expect(said.over.road!.steps.map(({ run }) => run)).toEqual(["SendInvoice-j1", "ShipParcel-s1", ""]);
    expect(said.late.road).toMatchObject({ ended: 0, at: 1 });
    expect(said.opened.title).toBe("Orders");
  }, 20_000);
  // Ten lines took 70 MB, twice in one question: a store of 650 MB gave up, was asked again, and the page took 7 s.
  test("each says when it last began, whatever the period of the page", async () => {
    const within = <T>(ask: () => Promise<T>) => reading({ project: HERE.project, environments: null, people: "shown" }, ask);
    const last = await within(() => flowsLast({ env: "DEV" }, by));
    // Until the steps are written down nobody knows, and nothing is said.
    if (how === "read from the events") return expect(last).toEqual({});
    expect(Object.fromEntries(Object.entries(last).map(([id, at]) => [id, at && Math.round((now - at) / MINUTE)]))).toEqual({ buying: 60, import: 50, joining: 80, order: 1, reading: 70 });
    expect((await within(() => lastOf({ env: "DEV", part: "flow", by }))).last).toBe(Math.max(...Object.values(last)));
    expect(await within(() => flowsLast({ env: "STG" }, by))).toEqual(Object.fromEntries(Object.keys(flows).map((id) => [id, 0])));
  });

  test("to follow a few takes little memory", async () => {
    const ten = "SELECT number AS visit FROM numbers(10)";
    expect(await query(`SELECT count() AS n FROM (${ten}) AS a INNER JOIN (${ten}) AS b USING (visit)`, { settings: { ...FOLLOWING, max_memory_usage: 20_000_000 } })).toEqual([{ n: 10 }]);
  });
  test("what is wrong with a flow is said where it is written", () => {
    const wrong = (steps: AppFlowJson["steps"], more: Partial<AppFlowJson> = {}) => reviewed(app({ flows: { order: { steps, ...more } } })).map(({ at, says }) => `${at}: ${says}`);
    expect(wrong([{ name: "a", on: { key: "gauge:stock" } }])).toEqual(["flows/order.steps[0].on: A gauge is not something that happens to one of them."]);
    expect(wrong([{ name: "a", on: { key: "all:requests" }, where: { shop: "x" } }])).toEqual([expect.stringMatching(/^flows\/order\.steps\[0\]\.on\.where\[0\]\.shop: There is no field "shop" here/)]);
    expect(wrong([{ name: "a", on: { key: "all:requests" } }], { follow: { entity: "order" } })).toEqual(['flows/order.follow: There is no entity "order" here.']);
  });
});
