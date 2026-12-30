/** Flows of things and of visits, worked out from what apps already send: requests, jobs, events, pages and clicks. On a real store. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { type AppFlowJson, type AppJson, type AskJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Actor } from "../../server/api/http.ts";
import { flowsLast } from "../../server/api/flows-last.ts";
import { lastOf } from "../../server/api/last.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { visitFile, visitFlows } from "../../server/api/visits.ts";
import { thingFile } from "../../server/api/thing-file.ts";
import { against } from "../../server/definitions/against.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { keepFlows, vocabularyOf } from "../../server/definitions/flow-lines.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { keep } from "../../server/definitions/store.ts";
import { understood } from "../../server/definitions/understood.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { iso } from "../../server/mcp/period.ts";
import { openProcess } from "../../server/mcp/open/process.ts";
import { answer } from "../../server/query/index.ts";
import { MOST_FOLLOWED_AGAIN } from "../../server/query/journey.ts";
import { areTooMany } from "../../server/query/went.ts";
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

/**
 * A rental: asked for on the site or by a partner, checked by a job that waits for papers, given back at a desk or in a box. A
 * refusal ends it, wherever it stands.
 */
const rental: AppFlowJson = {
  label: "Rentals",
  steps: [
    { name: "asked", on: { key: "route:rentals.ask" }, id: [{ ref: "route.params.id" }], or: [{ on: { key: "event:partner.asked" }, id: [{ ref: "rentalId" }] }] },
    { name: "checked", on: { key: "job:CheckPapers" }, id: [{ ref: "task.payload.id" }], within: "2h" },
    { name: "back", on: { key: "event:desk.returned" }, id: [{ ref: "rentalId" }], or: [{ on: { key: "event:box.returned" }, id: [{ ref: "box.rental" }], where: { "box.state": "locked" } }], within: "5d" },
  ],
  ends: [{ on: { key: "event:rental.refused" }, as: "Refused", id: [{ ref: "rentalId" }] }, { on: { key: "job:CheckPapers" }, as: "No papers", id: [{ ref: "task.payload.id" }], where: { outcome: "failed", code: "NONE" } }],
};
const asked = (ago: number, id: string) => line(ago, `ask-${id}`, { method: "POST", "route.pattern": "/rentals/:id", "route.name": "rentals.ask", status: 200, "route.params.id": id });
const papers = (ago: number, id: string, type: string, more: Line = {}) => line(ago, `papers-${id}-${ago}`, { service: "worker", "task.kind": "CheckPapers", "task.id": `papers-${id}`, "task.payload.id": id, outcome: type === "DONE" ? "succeeded" : type === "RETRY" || type === "FAILED" ? "failed" : "skipped", "taskOutcome.type": type, ...more });
const says = (ago: number, operation: string, id: string, more: Line = {}) => line(ago, `${operation}-${id}`, { operation, rentalId: id, ...more });
const rentals = [
  // 1: by the site, and back at the desk. 2: by a partner, and back in a box that was locked. 3: the box was left open.
  asked(300, "l1"), papers(290, "l1", "DONE"), says(100, "desk.returned", "l1"),
  says(300, "partner.asked", "l2"), papers(295, "l2", "WAIT"), papers(290, "l2", "DONE"), says(90, "box.returned", "x", { "box.rental": "l2", "box.state": "locked" }),
  asked(300, "l3"), papers(290, "l3", "DONE"), says(90, "box.returned", "x3", { "box.rental": "l3", "box.state": "open" }),
  // 4: its papers are waited for, for longer than two hours. 5: it will be tried again. 6: it gave up.
  asked(200, "l4"), papers(190, "l4", "WAIT"), papers(100, "l4", "AGAIN"), asked(30, "l5"), papers(20, "l5", "RETRY", { reason: "SCANNER_OFF" }), asked(30, "l6"), papers(20, "l6", "FAILED", { reason: "NO_PAPERS" }),
  // 7: refused before its papers were checked. 8: refused once they were. 9: refused, and it came back later all the same.
  asked(400, "l7"), says(390, "rental.refused", "l7"), asked(400, "l8"), papers(390, "l8", "DONE"), says(380, "rental.refused", "l8"), asked(400, "l9"), papers(395, "l9", "FAILED"), says(379, "rental.refused", "l9"), says(100, "desk.returned", "l9"),
  // 10: refused after it came back, which changes nothing. 11: a person stopped the check. 12: nobody knows how it went. 13: a failure that is an end.
  asked(300, "l10"), papers(290, "l10", "DONE"), says(280, "desk.returned", "l10"), says(270, "rental.refused", "l10"),
  asked(30, "l11"), papers(20, "l11", "CANCELLED", { outcome: "skipped" }), asked(30, "l12"), papers(20, "l12", "", { outcome: undefined, durationMs: 40 }),
  asked(30, "l13"), papers(20, "l13", "FAILED", { "taskOutcome.code": "NONE" }),
];

/** A contract: sent, opened by whoever signs, and signed. One that is refused is corrected and sent again. */
const contract: AppFlowJson = {
  label: "Contracts",
  steps: [
    { name: "sent", on: { key: "route:contracts.send" }, id: [{ ref: "route.params.id" }] },
    { name: "opened", on: { key: "event:contract.opened" }, id: [{ ref: "contractId" }], optional: true },
    { name: "signed", on: { key: "event:contract.signed" }, id: [{ ref: "contractId" }], within: "2h" },
  ],
  ends: [{ on: { key: "event:contract.refused" }, as: "Refused", id: [{ ref: "contractId" }] }, { on: { key: "event:contract.withdrawn" }, as: "Withdrawn", id: [{ ref: "contractId" }] }],
};
const sends = (ago: number, id: string, more: Line = {}) => line(ago, `send-${id}-${ago}`, { method: "POST", "route.pattern": "/contracts/:id/send", "route.name": "contracts.send", status: 200, "route.params.id": id, ...more });
const told = (ago: number, what: string, id: string, trace = `${what}-${id}-${ago}`) => line(ago, trace, { operation: `contract.${what}`, contractId: id });
const contracts = [
  // Refused, corrected and sent again. c1 is signed then, c2 waits, c3 waits for too long, c4 is refused once more, and c5 was opened the first time only.
  ...["c1", "c2", "c3", "c4", "c5"].flatMap((id) => [sends(400, id), told(390, "refused", id)]), told(395, "opened", "c5"),
  sends(300, "c1", { service: "desk" }), told(200, "signed", "c1"), sends(60, "c2"), sends(300, "c3"), sends(300, "c4"), told(290, "withdrawn", "c4"), sends(60, "c5"),
  // c6 is refused for good. c7 was sent twice before that, which begins nothing. c8 is signed, then refused, which changes nothing.
  sends(400, "c6"), told(390, "refused", "c6"), sends(400, "c7"), sends(380, "c7"), told(370, "refused", "c7"), sends(400, "c8"), told(390, "signed", "c8"), told(380, "refused", "c8"),
  // The request that sends it is written down when it is over, after the refusal that it met: c9 is refused at once, c10 is so twice.
  sends(400, "c9"), told(400.01, "refused", "c9", "send-c9-400"), sends(400, "c10"), told(400.01, "refused", "c10", "send-c10-400"), sends(300, "c10"), told(300.01, "refused", "c10", "send-c10-300"),
  // c13 is withdrawn and sent again by one request: it waits. What names nobody is nobody.
  sends(400, "c13"), told(60.01, "withdrawn", "c13", "send-c13-60"), sends(60, "c13"), sends(50, ""), told(45, "refused", ""),
  // Signed once it was refused, and sent again all the same: c14 waits. What the request did before it was over is of its round.
  sends(400, "c14"), told(390, "refused", "c14"), told(380, "signed", "c14"), sends(60, "c14"), told(60.01, "opened", "c14", "send-c14-60"),
  // c11 goes three times, and is reminded of the last one: that is no fourth. The refusal of c12 is all that is known of the first.
  sends(400, "c11"), told(390, "refused", "c11"), sends(350, "c11"), told(340, "withdrawn", "c11"), sends(330, "c11"), sends(320, "c11"), told(310, "signed", "c11"), told(390, "refused", "c12"), sends(60, "c12"),
];

const flows = {
  order, buying, rental, contract,
  import: { steps: [{ name: "asked", on: { key: "route:POST /imports" } }, { name: "read", on: { key: "job:ReadFile" } }, { name: "saved", on: { key: "job:SaveRows" } }] } satisfies AppFlowJson,
  reading: { follow: "visit", steps: [{ name: "list", on: { key: "page:/posts" } }, { name: "post", on: { key: "page:/posts/:id" } }] } satisfies AppFlowJson,
  joining: { follow: "user", steps: [{ name: "signed", on: { key: "event:signed.up" } }, { name: "invited", on: { key: "event:invited" } }] } satisfies AppFlowJson,
};
const entities: AppJson["entities"] = { contract: { ids: ["route.params.id", "contractId"] } };
const events = { "box.returned": { is: "event", id: "box.returned", fields: { "box.state": { kind: "choice", values: ["locked", "open"] } } } } as const;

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
    expect(reviewed(app({ flows, events, entities }))).toEqual([]);
    keep(DEFAULT_PROJECT, { app: app({ flows, events, entities }), places: {}, by: "Ada", note: "" });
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
    lines.push(...rentals, ...contracts);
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
  test("a step is done by any of the ways to do it, by a run that is settled, and a refusal ends all", async () => {
    const rows = (await ask({ from: "flow:rental", rows: ["id", "step", "state", "why"] } as never)) as { id: string; step: string; state: string; why: string | null }[];
    expect(Object.fromEntries(rows.map(({ id, step, state, why }) => [id, [step, state, why]]))).toEqual({
      l1: ["back", "done", null], l2: ["back", "done", null], l3: ["checked", "running", null],
      l4: ["asked", "stuck", null], l5: ["asked", "running", null], l6: ["asked", "failed", "NO_PAPERS"],
      l7: ["asked", "ended", "Refused"], l8: ["checked", "ended", "Refused"], l9: ["asked", "ended", "Refused"],
      l10: ["back", "done", null], l11: ["asked", "running", null], l12: ["asked", "running", null], l13: ["asked", "ended", "No papers"],
    });
    expect(await ask({ from: "flow:rental", measure: "count", where: [{ state: "ended" }], by: ["why"] })).toEqual({ Refused: 3, "No papers": 1 });
    expect(await ask({ from: "flow:rental", measure: { max: "duration" }, where: [{ id: "l8" }] })).toBe(20 * MINUTE);
    // The run that waited says nothing, so the step is as old as the one that went through.
    const [second] = (await ask({ from: "flow:rental", rows: ["id", "at.checked"], where: [{ id: "l2" }] } as never)) as { "at.checked": number }[];
    expect(Math.round((now - Number(new Date(second!["at.checked"]))) / MINUTE)).toBe(290);
  });
  test("one that is sent again after it was refused begins again, and its last round is what counts", async () => {
    const rows = (await ask({ from: "flow:contract", rows: ["id", "step", "state", "why", "duration", "service", "began.again"] } as never)) as { id: string; at: number | string; step: string; state: string; why: string | null; duration: number | null; service: string; "began.again": string | null }[];
    const ago = (at: number | string) => Math.round((now - Number(new Date(at))) / MINUTE);
    expect(Object.fromEntries(rows.map(({ id, at, step, state, why, duration, service, "began.again": again }) => [id, [step, state, why, ago(at), duration === null ? null : Math.round(duration / MINUTE), service, (again ?? "").split(" ").filter(Boolean).map((at) => ago(Number(at)))]]))).toEqual({
      c1: ["signed", "done", null, 300, 100, "desk", [300]], c2: ["sent", "running", null, 60, null, "api", [60]], c3: ["sent", "stuck", null, 300, null, "api", [300]], c4: ["sent", "ended", "Withdrawn", 300, 10, "api", [300]],
      c5: ["sent", "running", null, 60, null, "api", [60]], c6: ["sent", "ended", "Refused", 400, 10, "api", []], c7: ["sent", "ended", "Refused", 400, 30, "api", []], c8: ["signed", "done", null, 400, 10, "api", []],
      c9: ["sent", "ended", "Refused", 400, 0, "api", []], c10: ["sent", "ended", "Refused", 300, 0, "api", [300]], c11: ["signed", "done", null, 330, 20, "api", [350, 330]], c12: ["sent", "running", null, 60, null, "api", [60]],
      c13: ["sent", "running", null, 60, null, "api", [60]], c14: ["sent", "running", null, 60, null, "api", [60]],
    });
    expect((await ask({ from: "flow:contract", rows: ["id", "at.opened"], where: [{ id: "c5" }] } as never)) as object[]).toMatchObject([{ "at.opened": null }]);
    expect((await ask({ from: "flow:contract", rows: ["id", "at.opened"], where: [{ id: "c14" }] } as never)) as object[]).toMatchObject([{ "at.opened": expect.anything() }]);
  });
  test("it is one in every figure, and counted when its last round began", async () => {
    expect(await ask({ from: "flow:contract", measure: "count" })).toBe(14);
    expect(await ask({ from: "flow:contract", measure: "count", by: ["state"] })).toEqual({ done: 3, running: 5, stuck: 1, ended: 5 });
    expect(await ask({ from: "flow:contract", measure: "count", where: [{ state: "ended" }], by: ["why"] })).toEqual({ Refused: 4, Withdrawn: 1 });
    // Nothing else is asked, and it is the same number: those that were sent in the last six hours, for the last time. One request
    // withdrew c13 and sent it again. Nobody can say in which order without its first sending, which is not in these six hours.
    expect([await ask({ from: "flow:contract", measure: "count" }, 360), await ask({ from: "flow:contract", measure: "count", by: ["state"] }, 360)]).toEqual([10, { done: 2, running: 4, stuck: 1, ended: 3 }]);
    const over = async (by?: ["state"]) => { const { series } = (await ask({ from: "flow:contract", measure: "count", over: "1h", ...(by && { by }) })) as { series: { points: { value: number | null }[] }[] }; return series.flatMap(({ points }) => points).reduce((sum, { value }) => sum + (value ?? 0), 0); };
    expect([await over(), await over(["state"])]).toEqual([14, 14]);
    // c3 had two hours from the moment it was sent again: it got stuck 180 minutes ago, and none did in its first round.
    const got = (minutes: number) => ask({ from: "flow:contract", measure: "count", where: [{ transition: "stuck" }] }, minutes);
    expect([await got(170), await got(190), await got(600)]).toEqual([0, 1, 1]);
  }, 20_000);
  test("of too many nobody looks for those that began again, and that is said", async () => {
    const vocabulary = vocabularyOf(DEFAULT_PROJECT);
    const today = Math.floor(now / 86_400_000);
    const holding = (lines: number) => ({ ...boundsOf(DEFAULT_PROJECT, { env: "DEV", from: now - 600 * MINUTE, to: now + 1 }, by), vocabulary: { ...vocabulary, journeys: { ...vocabulary.journeys, "flow:contract": { ...vocabulary.journeys["flow:contract"]!, lines: { DEV: { [today - 40]: 9_000_000, [today]: lines }, PROD: { [today]: 9_000_000 } } } } } });
    const states = async (lines: number) => {
      const said = await reading({ project: HERE.project, environments: null, people: "shown" }, () => answer({ from: "flow:contract", measure: "count", by: ["state"] }, holding(lines)));
      return said.state === "measured" && said.data.shape === "groups" ? Object.fromEntries(said.data.groups.map(({ by, value }) => [by.state, value])) : said;
    };
    expect([areTooMany("flow:contract", holding(MOST_FOLLOWED_AGAIN)), areTooMany("flow:contract", holding(MOST_FOLLOWED_AGAIN + 1)), areTooMany("flow:order", holding(MOST_FOLLOWED_AGAIN + 1))]).toEqual([false, true, false]);
    expect(await states(MOST_FOLLOWED_AGAIN)).toEqual({ done: 3, running: 5, stuck: 1, ended: 5 });
    // As 2.3 would: what ended it is the last word.
    expect(await states(MOST_FOLLOWED_AGAIN + 1)).toEqual({ done: 1, ended: 13 });
    const said = await reading({ project: HERE.project, environments: null, people: "shown" }, () => answer({ from: "flow:contract", rows: ["id", "began.again"], limit: 1 }, holding(MOST_FOLLOWED_AGAIN + 1)));
    expect(said.state === "measured" && said.data.shape === "rows" && said.data.rows[0]!["began.again"]).toBeNull();
    // Each flow that something ends is counted by day once it is written down.
    const { kept, lines } = vocabulary.journeys["flow:contract"]!;
    if (kept) expect(Object.values(lines!.DEV!).reduce((sum, n) => sum + n, 0)).toBe((await query<{ n: number }>("SELECT toUInt32(count()) AS n FROM flow_lines WHERE Flow = {kept:String} AND Environment = 'DEV'", { params: { kept } }))[0]!.n);
  }, 20_000);
  test("the page of one that began again shows its last round, and says where it did", async () => {
    const here = { env: "DEV", from: now - 600 * MINUTE, to: now + 1 };
    const seen = <T,>(run: () => Promise<T>) => reading({ project: HERE.project, environments: null, people: "shown" }, run);
    const { process } = await seen(() => processFile({ ...here, id: "contract" }, by));
    expect(process).toMatchObject({ began: 14, finished: 3, underWay: 6, late: 1, ended: [{ as: "Refused", count: 4 }, { as: "Withdrawn", count: 1 }] });
    const file = (id: string) => seen(() => thingFile({ process: "contract", key: id, ...here }, by));
    const c1 = await file("c1");
    expect([c1.road!.began, c1.road!.ended, c1.road!.again]).toEqual([now - 300 * MINUTE, now - 200 * MINUTE, [now - 300 * MINUTE]]);
    expect(c1.road!.steps.map(({ label, state }) => [label, state])).toEqual([["Signed", "done"]]);
    expect((await file("c5")).road!.steps.map(({ label, state }) => [label, state])).toEqual([["Signed", "missing"]]);
    expect((await file("c6")).road!.again).toEqual([]);
    // Its story keeps the first round, and says where the second one began.
    const c4 = (await seen(() => thingFile({ entity: "contract", id: "c4", ...here }, by))).thing!;
    expect(c4.events.map(({ route, name, again }) => [route || name, again ?? false])).toEqual([["contract.withdrawn", false], ["POST /contracts/:id/send", true], ["contract.refused", false], ["POST /contracts/:id/send", false]]);
    // An agent reads the same.
    const open = (id: string) => seen(() => openProcess(id, { actor: by, project: DEFAULT_PROJECT, environment: "DEV", from: here.from, to: here.to, now: here.to, limit: 20 }));
    expect(await open("contract/c1")).toMatchObject({ state: "done", answers: [{ says: "Done in 1 h 40 min" }], when: { beganAgain: iso(now - 300 * MINUTE) } });
    expect(await open("contract/c4")).toMatchObject({ state: "ended", answers: [{ says: 'Ended as "Withdrawn" after 10 min' }] });
    expect(await open("contract/c3")).toMatchObject({ state: "late", answers: [{ says: 'Waiting at "Signed" for 5 h' }], when: { beganAgain: iso(now - 300 * MINUTE) } });
    expect((await open("contract/c6")).when).not.toHaveProperty("beganAgain");
  }, 60_000);
  test("those that got stuck in the period, whenever they began, and what came since does not undo it", async () => {
    // l4 was asked for 200 minutes ago and had two hours. o2 was to be shipped within the hour of its invoice, 199 minutes ago.
    const got = (from: "flow:rental" | "flow:order", minutes: number, id: string[]) => ask({ from, measure: "count", where: [{ transition: "stuck", id }] }, minutes);
    expect(await got("flow:rental", 85, ["l1", "l3", "l4", "l7", "l9"])).toBe(1);
    expect(await got("flow:rental", 75, ["l1", "l3", "l4", "l7", "l9"])).toBe(0);
    expect(await got("flow:order", 150, ["o1", "o2", "o4"])).toBe(1);
    // Five minutes for the invoice. o4 had it at once, o5 failed before that, and o9 to o11 never had one.
    expect(await got("flow:order", 600, ["o4", "o5"])).toBe(0);
    expect(await got("flow:order", 600, ["o9", "o10", "o11"])).toBe(3);
    // Each is counted when it got stuck, and not when it began.
    const line = (await ask({ from: "flow:order", measure: "count", where: [{ transition: "stuck", id: "o2" }], over: "10m" }, 200)) as { series: { points: { at: number; value: number | null }[] }[] };
    const [at] = line.series[0]!.points.filter(({ value }) => value);
    expect(Math.abs(at!.at - (now - 139 * MINUTE))).toBeLessThanOrEqual(10 * MINUTE);
    expect(await ask({ from: "flow:order", measure: "count", by: ["transition"] })).toContain("`transition` says which ones are counted");
  }, 30_000);
  test("before new definitions are applied, how many would stand elsewhere", async () => {
    const compared = async (rental: AppFlowJson, id = "rental") => {
      const { signals, ...rest } = understood(app({ flows: { ...flows, rental }, events, entities }));
      const all = await reading({ project: HERE.project, environments: null, people: "shown" }, () => against({ ...rest, signals }, DEFAULT_PROJECT, "DEV", by, now + 1));
      return all.filter(({ at, says }) => at === `flows/${id}` && /today/.test(says));
    };
    expect(await compared(rental)).toEqual([]);
    const { ends: _, ...endless } = rental;
    expect(await compared(endless)).toEqual([{ at: "flows/rental", good: false, says: expect.stringMatching(/^4 of 13 would stand elsewhere than today: l\d+ is ended after "(asked|checked)", and would be /) }]);
    // Without its ends the same contract is known by its first round, and one that is refused is late for ever.
    const { ends: __, ...forGood } = contract;
    expect(await reading({ project: HERE.project, environments: null, people: "shown" }, () => against(understood(app({ flows: { ...flows, contract: forGood }, events, entities })), DEFAULT_PROJECT, "DEV", by, now + 1)).then((all) => all.filter(({ at, says }) => at === "flows/contract" && /today/.test(says)))).toEqual([{ at: "flows/contract", good: false, says: expect.stringMatching(/^9 of 14 would stand elsewhere than today: c\d+ is \w+ after "sent", and would be stuck after "sent"\.$/) }]);
    expect(await compared({ ...rental, label: "Vans" })).toEqual([{ at: "flows/rental", good: true, says: "All 13 stand where they do today." }]);
    // Applied by 2.3, and the same files again: a run that waits, that is tried again, that was stopped or that nobody knows of had done its step.
    db.query("UPDATE definitions SET vigie = NULL, version = version + 1 WHERE version = (SELECT max(version) FROM definitions)").run();
    expect(await compared(rental)).toEqual([{ at: "flows/rental", good: false, says: expect.stringMatching(/^4 of 13 would stand elsewhere than today: l\d+ is \w+ after "checked", and would be \w+ after "asked"\.$/) }]);
    expect(await compared(rental, "order")).toEqual([{ at: "flows/order", good: true, says: "All 9 stand where they do today." }]);
    expect(await compared(rental, "reading")).toEqual([]);
    db.query("UPDATE definitions SET vigie = '2.4.0', version = version + 1 WHERE version = (SELECT max(version) FROM definitions)").run();
    if (how !== "read from the events") await keepFlows();
  }, 60_000);
  test("the pages say who was refused, and wait for nothing of them", async () => {
    const here = { env: "DEV", from: now - 600 * MINUTE, to: now + 1 };
    const file = await reading({ project: HERE.project, environments: null, people: "shown" }, () => processFile({ ...here, id: "rental" }, by));
    expect(file.process).toMatchObject({ began: 13, finished: 3, late: 1, failed: 1, ended: [{ as: "Refused", count: 3 }, { as: "No papers", count: 1 }] });
    expect(file.steps.map(({ kind, through, waits }) => [kind, through, waits.map(({ key }) => key).toSorted()])).toEqual([["checked", 5, ["l11", "l12", "l4", "l5", "l6"]], ["back", 3, ["l3"]]]);
    const over = await reading({ project: HERE.project, environments: null, people: "shown" }, () => processFile({ ...here, id: "rental", over: true }, by));
    expect(over.finished.map(({ key, ended }) => `${key} ${ended ?? "done"}`)).toEqual(["l13 No papers", "l2 done", "l1 done", "l10 done", "l9 Refused", "l8 Refused", "l7 Refused"]);
    const road = async (key: string) => (await reading({ project: HERE.project, environments: null, people: "shown" }, () => thingFile({ process: "rental", key, ...here }, by))).road!;
    expect((await road("l8")).steps.map(({ label, state }) => [label, state])).toEqual([["Checked", "done"], ["Refused", "ended"]]);
    expect((await road("l8")).ended).toBe(now - 380 * MINUTE);
    expect((await road("l7")).steps.map(({ label, state }) => [label, state])).toEqual([["Refused", "ended"]]);
    // One that nobody refused has no such step on its road.
    expect((await road("l3")).steps.map(({ label, state }) => [label, state])).toEqual([["Checked", "done"], ["Back", "missing"]]);
    expect((await road("l1")).steps.map(({ label }) => label)).toEqual(["Checked", "Back"]);
  }, 60_000);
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
    expect(said.board.processes.map(({ id, title }) => [id, title])).toEqual([["order", "Orders"], ["rental", "Rentals"], ["contract", "Contracts"], ["import", "Import"]]);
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
    expect(Object.fromEntries(Object.entries(last).map(([id, at]) => [id, at && Math.round((now - at) / MINUTE)]))).toEqual({ buying: 60, contract: 50, import: 50, joining: 80, order: 1, reading: 70, rental: 30 });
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
    expect(wrong([{ name: "a", on: { key: "all:requests" }, or: [{ on: { key: "all:jobs" }, where: { shop: "x" } }] }])).toEqual([expect.stringMatching(/^flows\/order\.steps\[0\]\.or\[0\]\.on\.where\[0\]\.shop: There is no field "shop" here/)]);
    expect(wrong([{ name: "a", on: { key: "page:/a" } }], { follow: "visit", ends: [{ on: { key: "page:/b" }, as: "Left" }] })).toEqual([expect.stringMatching(/^flows\/order\.ends: Visits are counted at each step they reach/)]);
    expect(wrong([{ name: "a", on: { key: "all:requests" } }], { follow: { entity: "order" } })).toEqual(['flows/order.follow: There is no entity "order" here.']);
  });
});
