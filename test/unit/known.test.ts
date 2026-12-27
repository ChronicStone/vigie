/** What `about(…)` and `project(…)` change once they are applied. Everything here is invented. */
import { afterEach, beforeEach, describe, expect, test, spyOn } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { about, monitor, named, project, signal, tasks } from "../../server/builder/index.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { appliedChannels } from "../../server/definitions/channels.ts";
import { explained, forgetRows, isExpected, namesHere, teamOf, tellsOf, withinOf } from "../../server/definitions/known.ts";
import { keep } from "../../server/definitions/store.ts";
import { alertsOf } from "../../server/definitions/watching.ts";
import { explainError, loadExtensions, registry } from "../../server/extensions/index.ts";
import { channelsFor } from "../../server/sending.ts";
import { db } from "../../server/state/db.ts";
import { noteIssues } from "../../server/state/issues.ts";

const apply = (...definitions: unknown[]) => { const { manifest, problems } = collect(definitions); expect(problems).toEqual([]); return keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Lena", note: "" }).manifest; };
const receipt = named.job<{ orderId: string }>("receipts.email");
const pay = named.route("/orders/:id/pay");
const declined = named.error("CardDeclined");

beforeEach(() => { db.query("DELETE FROM issues").run(); forgetRows(); });
afterEach(() => { db.query("DELETE FROM definitions").run(); });

const event = (attributes: Record<string, string>) => ({ Environment: "PRD", ServiceName: "shop-worker", ServiceVersion: "1", SeverityText: "info", Body: "", TraceId: "t", LogAttributes: attributes });
const ran = (error?: string, kind = "receipts.email") => event({ "task.kind": kind, outcome: error ? "failed" : "succeeded", ...(error && { "error.name": error, "error.message": `${error} said no` }) });
const issues = () => db.query<{ name: string; why: string | null; fix: string | null; events: number }, []>("SELECT name, why, fix, events FROM issues ORDER BY name").all();
const note = (...rows: ReturnType<typeof event>[]) => { noteIssues(rows, "log"); return issues().map(({ name }) => name); };

describe("problem", () => {
  test("without a word, every failure is one", () => expect(note(ran("SmtpBusy"))).toEqual(["SmtpBusy"]));
  test("false: the error never becomes an issue, wherever it happens, and an issue from before is expected", () => {
    apply(about(declined, { problem: false }));
    expect(note(ran("CardDeclined"), event({ method: "POST", "route.pattern": "/orders/:id/pay", status: "500", "error.name": "CardDeclined", "error.message": "no" }), ran("SmtpBusy"))).toEqual(["SmtpBusy"]);
    expect([isExpected("CardDeclined"), isExpected("SmtpBusy")]).toEqual([true, false]);
  });
  test("a name may end with a star", () => {
    apply(about(named.error("Card*"), { problem: false }));
    expect(note(ran("CardDeclined"), ran("CardExpired"), ran("Cards"), ran("Timeout"))).toEqual(["Timeout"]);
  });
  test("after 3: only once the job failed three times in a row, across batches", () => {
    apply(about(receipt, { problem: { after: 3 } }));
    expect(note(ran("SmtpBusy"), ran("SmtpBusy"))).toEqual([]);
    expect(note(ran(), ran("SmtpBusy"), ran("SmtpBusy"))).toEqual([]);
    expect(note(ran("SmtpBusy", "receipts.render"))).toEqual(["SmtpBusy"]);
    db.query("DELETE FROM issues").run();
    expect(note(ran("AddressRefused"))).toEqual(["AddressRefused"]);
    expect(note(ran("SmtpBusy"))).toEqual(["AddressRefused", "SmtpBusy"]);
  });
  test("a job that started says nothing of how it ends", () => {
    apply(about(receipt, { problem: { after: 2 } }));
    const started = event({ "task.kind": "receipts.email", action: "task.started" });
    expect(note(ran("SmtpBusy"), started, ran("SmtpBusy"))).toEqual(["SmtpBusy"]);
  });
  test("what an error says wins over what its job says", () => {
    apply(about(receipt, { problem: { after: 3 } }), about(declined, { problem: { after: 1 } }));
    expect(note(ran("CardDeclined"), ran("SmtpBusy"))).toEqual(["CardDeclined"]);
  });
  test("spans count too, and one request that raised two errors counts once", () => {
    apply(about(pay, { problem: { after: 2 } }));
    const threw = (name: string) => ({ EventsName: ["exception"], EventsAttributes: [{ "exception.type": name, "exception.message": name }] });
    const quiet = { EventsName: [], EventsAttributes: [] };
    const span = (over: object) => ({ TraceId: "t1", ParentSpanId: "", SpanKind: "Server", SpanName: "POST /orders/:id/pay", StatusCode: "Error", StatusMessage: "", ServiceName: "api", ServiceVersion: "1", Environment: "PRD", SpanAttributes: { "http.route": "/orders/:id/pay", "http.request.method": "POST" }, ...quiet, ...over });
    const refused = (trace: string) => [span({ TraceId: trace, ParentSpanId: "p", SpanKind: "Client", SpanAttributes: {}, ...threw("Refused") }), span({ TraceId: trace, ...threw("Broken") })];
    const names = (rows: object[]) => { noteIssues(rows, "span"); return issues().map(({ name }) => name); };
    expect(names(refused("a"))).toEqual([]);
    expect(names([span({ TraceId: "b", StatusCode: "Ok" }), ...refused("c")])).toEqual([]);
    expect(names(refused("d"))).toEqual(["Broken", "Refused"]);
  });
});

test("why and fix are the team's words, filled with what the error carried", async () => {
  apply(about(declined, { why: (error) => `The bank refused it: ${error.message}`, fix: "Nothing on our side." }));
  note(ran("CardDeclined"));
  expect(issues()[0]).toMatchObject({ why: "The bank refused it: CardDeclined said no", fix: "Nothing on our side." });
  expect(explainError({ "error.name": "CardDeclined", "error.message": "no funds", why: "what the app said" })).toMatchObject({ why: "The bank refused it: no funds", fix: "Nothing on our side." });
  expect(explained({ "error.name": "Other" })).toEqual({ why: "", fix: "" });
});

test("owner: of a job, and of any alert that watches it, through the signals between them", () => {
  const sent = signal("receipt.sent", { from: tasks.of(receipt).where({ outcome: "succeeded" }) });
  const few = monitor("few-receipts", sent.count(), { below: 1, within: "1h" });
  const manifest = apply(about(receipt, { owner: "Shop" }), about(pay, { owner: "Checkout" }), sent, few);
  const [alert] = alertsOf(DEFAULT_PROJECT, manifest);
  expect(teamOf(alert!.rule.when)).toBe("Shop");
  expect(teamOf({ source: "route-p95", route: "/orders/:id/pay", method: "POST" })).toBe("Checkout");
  expect(teamOf({ source: "new-error" })).toBeNull();
});

test("within: how long, and an alert only when somebody is to be told", () => {
  const manifest = apply(about(receipt, { within: "5s" }), about(pay, { within: "800ms", notify: "checkout" }));
  expect([withinOf("jobs", "receipts.email"), withinOf("routes", "POST /orders/:id/pay", "/orders/:id/pay"), withinOf("jobs", "other")]).toEqual([5000, 800, 0]);
  expect(alertsOf(DEFAULT_PROJECT, manifest).map(({ id, name, rule }) => ({ id, name, above: rule.above, notify: rule.notify, unit: rule.unit }))).toEqual([{ id: "routes//orders/:id/pay", name: "/orders/:id/pay is slow", above: 800, notify: ["checkout"], unit: "ms" }]);
});

test("notify of an error, names of hosts, and channels", async () => {
  await loadExtensions();
  const before = registry.catalog.providers;
  apply(about(declined, { notify: "checkout" }), project("shop", { names: { "api.paynest.example": "Paynest" }, notify: { checkout: { slack: "SLACK_CHECKOUT_TEST" }, desk: { email: "desk@comptoir-lune.example" } } }));
  expect(tellsOf("CardDeclined", DEFAULT_PROJECT)).toEqual(["checkout"]);
  expect(tellsOf("Other", DEFAULT_PROJECT)).toBeUndefined();
  expect(namesHere()).toEqual({ "api.paynest.example": "Paynest" });
  expect(registry.catalog.providers).toEqual({ ...before, "api.paynest.example": "Paynest" });
  expect(appliedChannels(DEFAULT_PROJECT).map(({ name, to }) => [name, to])).toEqual([["checkout", "SLACK_CHECKOUT_TEST"], ["desk", "desk@comptoir-lune.example"]]);
  const [channel] = channelsFor(DEFAULT_PROJECT, ["checkout"]);
  expect(channel!.name).toBe("checkout");
  // Someone who writes definitions can name any variable: what they are told does not say whether the server has it. Its log does.
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const refusal = () => channel!.send({ tone: "info", title: "x", summary: "" } as never).then(() => "sent", (error: Error) => error.message);
  const missing = await refusal();
  process.env.SLACK_CHECKOUT_TEST = "not an address";
  const wrong = await refusal();
  const log = warned.mock.calls.flat().join("\n");
  warned.mockRestore();
  expect(missing).toBe("SLACK_CHECKOUT_TEST holds no address that starts with https:// on the server of Vigie. Its log says why.");
  expect(wrong).toBe(missing);
  expect(log).toContain("SLACK_CHECKOUT_TEST, which is not set");
  expect(log).toContain("SLACK_CHECKOUT_TEST, which is set and is not an address");
  delete process.env.SLACK_CHECKOUT_TEST;
});
