import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { ADAPTER_VERSION, defineAdapter, type Host, logOf } from "../../sdk/host.ts";
import { hear, type RunSeen, type Seen } from "../../sdk/recorder.ts";
import { weFollow } from "../../sdk/place.ts";
import { ambient, connect, type Told, type Wire, within } from "../../sdk/runtime.ts";
import { choice, vigie } from "../../sdk/index.ts";

const customer = vigie.context({ plan: choice(["free", "team"]) });
let lines: (Wire & { time: number })[] = [];
let measured: { told: Told; fields: Wire }[] = [];
let seen: Seen[] = [];
const runs = () => seen.flatMap((one) => ("run" in one ? [one.run] : []));
const ended = () => lines.filter(({ action }) => action !== "task.started") as Record<string, any>[];
let stops: (() => void)[] = [];
beforeEach(() => {
  [lines, measured, seen] = [[], [], []];
  const begun = { within: <T>(work: () => T) => work(), step: <T>(_: string, work: () => T) => work(), end() {} };
  stops = [connect({ version: "test", side: "server", emit() {}, begin: () => begun, measure: (told, fields) => void measured.push({ told, fields }), record: (event, time) => void lines.push({ ...event, time }) }, true), hear((one) => void seen.push(one))];
});
afterEach(() => stops.forEach((stop) => stop()));
const host = defineAdapter({ name: "press-queue", version: ADAPTER_VERSION });

const job = { name: "parcels.ship", id: "p-1", queue: "shipping", attempt: 2 };
test("a run is a line when it begins and one when it ends, with what its queue knows and nothing more", () => {
  const run = host.run({ ...job, about: "order:7781" });
  expect(run.within(() => 42)).toBe(42);
  run.done();
  run.failed(new Error("late"));
  expect(lines[0]).toMatchObject({ operation: "task.parcels.ship", action: "task.started", message: "parcels.ship started", task: { id: "p-1", attempt: 2, key: "order:7781" } });
  expect(ended()).toHaveLength(1);
  expect(ended()[0]).toMatchObject({ operation: "parcels.ship", outcome: "succeeded", task: { kind: "parcels.ship", id: "p-1", attempt: 2, queue: "shipping", key: "order:7781" } });
  // How long it waited is not known here, and nobody asked for it.
  expect(ended()[0]!.task).not.toHaveProperty("waitMs");
  expect(ended()[0]).not.toHaveProperty("cause");
  expect(ended()[0]!.trace_id).toMatch(/^[0-9a-f]{32}$/);
  expect(lines[0]!.trace_id).toBe(ended()[0]!.trace_id);
});

test("a failure says whether it was the last, and says so when nobody knows", () => {
  const error = Object.assign(new Error("Failed query: x\nparams: ines@example.com"), { code: "E_CARRIER" });
  for (const more of [{ last: false }, { last: true }, {}]) host.run(job).failed(error, more);
  expect(ended().map(({ taskOutcome }) => taskOutcome)).toMatchObject([{ type: "RETRY", code: "E_CARRIER" }, { type: "FAILED" }, { type: "FAILED", last: "unknown" }]);
  expect(ended()[1]!.taskOutcome).not.toHaveProperty("last");
  expect(ended()[0]).toMatchObject({ level: "error", outcome: "failed", reason: "E_CARRIER", error: { name: "Error", code: "E_CARRIER", stack: expect.stringContaining("host.test.ts") } });
  expect(JSON.stringify(lines)).not.toContain("ines@");
  expect(runs().map(({ outcome, last }) => [outcome, last])).toEqual([["failed", false], ["failed", true], ["failed", undefined]]);
});

test("one that had nothing to do, and one that is put off, are no failures of the job", () => {
  host.run(job).skipped("PICKED_UP_IN_SHOP");
  host.run(job).later("CARRIER_CLOSED", { at: new Date("2027-01-04T06:00:00Z") });
  expect(ended()).toMatchObject([{ outcome: "skipped", taskOutcome: { code: "PICKED_UP_IN_SHOP" } }, { outcome: "retry", taskOutcome: { type: "RETRY", code: "CARRIER_CLOSED" }, task: { retryAt: "2027-01-04T06:00:00.000Z" } }]);
  for (const one of ended()) expect(one).not.toHaveProperty("error");
});

test("work that says it was refused stays refused, and its job stays what its queue says", () => {
  const error = Object.assign(new Error("Another account"), { code: "E_ACCOUNT" });
  const refused = (end: (run: ReturnType<Host["run"]>) => void, reason?: string) => {
    const run = host.run(job);
    logOf(run)!.set({ outcome: "denied", reason });
    end(run);
  };
  refused((run) => run.failed(error, { last: true }), "ACCOUNT_MISMATCH");
  refused((run) => run.failed(error, { last: false }));
  refused((run) => run.later("ASKED_AGAIN"), "ACCOUNT_MISMATCH");
  refused((run) => run.done(), "ACCOUNT_MISMATCH");
  expect(ended()).toMatchObject([
    { level: "warn", outcome: "denied", reason: "ACCOUNT_MISMATCH", taskOutcome: { type: "FAILED", code: "ACCOUNT_MISMATCH", reason: "Another account" } },
    { level: "warn", outcome: "denied", reason: "E_ACCOUNT", taskOutcome: { type: "RETRY", code: "E_ACCOUNT" } },
    { outcome: "denied", reason: "ACCOUNT_MISMATCH", taskOutcome: { type: "RETRY", code: "ACCOUNT_MISMATCH" } },
    { outcome: "denied", reason: "ACCOUNT_MISMATCH", taskOutcome: { type: "SUCCEEDED", code: "ACCOUNT_MISMATCH" } },
  ]);
  // It is no error of the app.
  for (const one of ended()) expect(one).not.toHaveProperty("error");
  expect(runs().map(({ outcome, reason, last }) => [outcome, reason, last])).toEqual([["denied", "ACCOUNT_MISMATCH", true], ["denied", "E_ACCOUNT", false], ["denied", "ACCOUNT_MISMATCH", undefined], ["denied", "ACCOUNT_MISMATCH", undefined]]);
  // Anything else that it said before it threw is over with the error.
  lines = [];
  const run = host.run(job);
  logOf(run)!.set({ outcome: "succeeded" });
  run.failed(error);
  expect(ended()[0]).toMatchObject({ level: "error", outcome: "failed", reason: "E_ACCOUNT", error: { message: "Another account" } });
});

test("what was packed where it was asked for comes back in the run, and what is learned in it is on it", async () => {
  const from = within({ trace: "ab".repeat(16), user: "u_7", context: {} }, () => host.carrier());
  const run = host.run({ ...job, from, readyAt: new Date(Date.now() - 5_000) });
  await run.within(async () => {
    await Promise.resolve();
    expect(ambient()).toMatchObject({ cause: "ab".repeat(16), user: "u_7", run: { kind: "parcels.ship", id: "p-1", attempt: 2, queue: "shipping" } });
    customer.set({ plan: "team" });
  });
  run.done();
  expect(ended()[0]).toMatchObject({ cause: { trace_id: "ab".repeat(16) }, user: { id: "u_7" }, plan: "team" });
  expect(ended()[0]!.trace_id).not.toBe("ab".repeat(16));
  expect(ended()[0]!.task.waitMs).toBeGreaterThanOrEqual(5_000);
  expect(host.carrier()).toBeUndefined();
});

test("two runs at once keep their own", async () => {
  const one = async (id: string, plan: "free" | "team") => {
    const run = host.run({ name: "mail", id, from: JSON.stringify({ trace: id.repeat(32), user: id }) });
    await run.within(async () => (await Bun.sleep(2), customer.set({ plan }), await Bun.sleep(2)));
    run.done();
  };
  await Promise.all([one("a", "free"), one("b", "team")]);
  expect(ended().map(({ user, plan, cause }) => [user.id, plan, cause.trace_id[0]]).toSorted()).toEqual([["a", "free", "a"], ["b", "team", "b"]]);
});

test("a command has a code that says how it ended, and a clock an id of its own for each run", () => {
  host.run({ name: "orders:clean", is: "command" }).failed(new Error("no"));
  host.run({ name: "orders:clean", is: "command" }).done();
  const cron = [host.run({ name: "nightly", is: "cron" }), host.run({ name: "nightly", is: "cron" })];
  for (const run of cron) run.done();
  const [failed, done, first, second] = ended();
  expect(failed).toMatchObject({ operation: "command.run", outcome: "failed", command: { name: "orders:clean", exitCode: 1 } });
  expect(done).toMatchObject({ outcome: "succeeded", command: { exitCode: 0 } });
  expect(first!.task.id).not.toBe(second!.task.id);
});

test("whatever Vigie does, the work runs once and gives what it gives", () => {
  const said = spyOn(console, "warn").mockImplementation(() => {});
  try {
    let ran = 0;
    const broken = { get name(): string { throw new Error("no name"); } } as never;
    const run = host.run(broken);
    expect(run.within(() => ++ran)).toBe(1);
    run.done();
    expect(() => host.run(job).within(() => { ran++; throw new RangeError("mine"); })).toThrow(new RangeError("mine"));
    expect(ran).toBe(2);
    const later: Host = defineAdapter({ name: "tomorrow", version: 99 });
    expect(later.run(job).within(() => "ran")).toBe("ran");
    expect(said.mock.calls.flat().join()).toContain("tomorrow speaks version 99");
  } finally {
    said.mockRestore();
  }
});

test("a request is in the trace of the page that asked, and says its route once it is known", () => {
  const headers = new Headers({ traceparent: `00-${"cd".repeat(16)}-${"12".repeat(8)}-01` });
  const request = host.request({ method: "GET", headers });
  request.within(() => customer.set({ plan: "free" }));
  request.end({ route: "/orders/:id", status: 404 });
  const other = host.request({ method: "POST", route: "/pay", headers: new Headers() });
  other.end({ error: Object.assign(new Error("no"), { status: 503 }) });
  host.request({ method: "GET", route: "/", headers: new Headers() }).end({});
  expect(lines).toMatchObject([
    { operation: "GET /orders/:id", method: "GET", status: 404, outcome: "failed", reason: "HTTP_404", trace_id: "cd".repeat(16), plan: "free" },
    { operation: "POST /pay", status: 503, outcome: "failed", error: { message: "no" } },
    { operation: "GET /" },
  ]);
  expect(lines[0]).not.toHaveProperty("error");
  expect(lines[2]).not.toHaveProperty("status");
});

test("a call says how it went, and one that nobody classified is only answered", () => {
  host.call({ provider: "Parcelo", operation: "labels.create" }).end({ status: 503 });
  host.call({ provider: "Parcelo", operation: "labels.create" }).end({ error: Object.assign(new Error("ines@example.com refused"), { code: "ECONNREFUSED" }) });
  host.call({ provider: "Parcelo", operation: "labels.create" }).end({});
  expect(lines).toMatchObject([
    { span: "Parcelo labels.create", kind: "client", "peer.service": "Parcelo", "provider.operation": "labels.create", "http.response.status_code": 503, failed: true },
    { failed: true, "error.type": "ECONNREFUSED", "provider.answer": "failed" },
    { failed: false, "provider.answer": "answered" },
  ]);
  expect(JSON.stringify(lines)).not.toContain("ines@");
});

test("how a queue stands is asked in a while, and what it cannot say is not zero", async () => {
  const waits = Promise.withResolvers<void>();
  host.queue(async () => (setTimeout(waits.resolve, 0), [{ kind: "mail", due: 3, running: 1, oldestMs: 90_000 }, { kind: "sms", due: 2 }, { kind: "idle", due: 0 }]));
  await waits.promise;
  expect(measured.map(({ fields }) => fields)).toEqual([
    { "task.kind": "mail", "task.state": "due", backlog: 3 }, { "task.kind": "mail", "task.state": "running", backlog: 1 }, { "task.kind": "mail", oldest_due_age: 90 },
    { "task.kind": "sms", "task.state": "due", backlog: 2 },
    { "task.kind": "idle", "task.state": "due", backlog: 0 }, { "task.kind": "idle", oldest_due_age: 0 },
  ]);
});

// ── In a trace of OpenTelemetry ─────────────────────────────────────────────────────────────────────────────────────

const sent = new InMemorySpanExporter();
afterAll(() => { weFollow(false); for (const each of [context, trace]) each.disable(); });
test("with OpenTelemetry a run is a step of its own, and what entered a queue is on the step that asked", async () => {
  for (const each of [context, trace]) each.disable();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: sent })] }));
  weFollow(true);
  const queued = (id: string) => host.queued({ name: "mail", id, queue: "post", askedAt: new Date(1_798_000_000_000) });
  trace.getTracer("app").startActiveSpan("POST /pay", (span) => (queued("m-1"), span.end()));
  // In one breath, outside of a request: together.
  for (const id of ["m-2", "m-3"]) queued(id);
  await Promise.resolve();
  const run = host.run(job);
  run.within(() => trace.getTracer("app").startSpan("SELECT orders").end());
  run.failed(new Error("no"), { last: true });
  const spans = sent.getFinishedSpans();
  expect(spans.map(({ name, events }) => [name, events.map(({ attributes }) => attributes!["task.id"])])).toEqual([["POST /pay", ["m-1"]], ["post add", ["m-2", "m-3"]], ["SELECT orders", []], ["task parcels.ship", []]]);
  const [select, task] = spans.slice(2);
  expect(select!.parentSpanContext!.spanId).toBe(task!.spanContext().spanId);
  expect(task).toMatchObject({ kind: 4, status: { code: 2, message: "no" }, attributes: { "task.id": "p-1", "task.kind": "parcels.ship", "task.attempt": 2, "task.queue": "shipping" } });
  expect(ended()[0]).toMatchObject({ trace_id: task!.spanContext().traceId, span_id: task!.spanContext().spanId });
  expect(runs()).toMatchObject([{ outcome: "failed", last: true }] satisfies Partial<RunSeen>[]);
});
