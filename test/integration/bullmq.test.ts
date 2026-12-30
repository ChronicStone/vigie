/** Real jobs of BullMQ, on a real Redis: `docker run --rm -p 127.0.0.1:6379:6379 redis:7-alpine`, and `VIGIE_TEST_REDIS`. */
import type { Socket } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DelayedError, FlowProducer, Queue, QueueEvents, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { vigieBullMQ } from "../../sdk/bullmq.ts";
import { checkAdapter } from "../../sdk/check.ts";
import { hear, recorder, recordWith, type Seen } from "../../sdk/recorder.ts";
import { within } from "../../sdk/runtime.ts";
import { run } from "../../sdk/run.ts";
import { weFollow } from "../../sdk/place.ts";

const { VIGIE_TEST_REDIS } = process.env;
const NAME = `labels-${process.pid}`;
const ASKED = { trace: "c7".repeat(16), user: "u_1" };
const asked = <T>(work: () => T) => within({ ...ASKED, span: "c7".repeat(8), context: {} }, work);

describe.skipIf(!VIGIE_TEST_REDIS)("the jobs of BullMQ", () => {
  const { hostname: host, port } = new URL(VIGIE_TEST_REDIS ?? "redis://127.0.0.1:6379");
  const connection = { host, port: Number(port) || 6379, maxRetriesPerRequest: null };
  const heard: Seen[] = [];
  const stop = hear((seen) => heard.push(seen));
  const telemetry = vigieBullMQ();
  const does = new Map<string, (job: Job, token?: string) => unknown>();
  let queue: Queue, worker: Worker, events: QueueEvents, redis: Redis;
  beforeAll(async () => {
    redis = new Redis(connection);
    queue = new Queue(NAME, { connection, telemetry });
    events = new QueueEvents(NAME, { connection });
    worker = new Worker(NAME, async (job, token) => does.get(job.name)?.(job, token), { connection, telemetry, autorun: false, concurrency: 4 });
    for (const one of [queue, worker, events]) telemetry.observe(one);
    worker.on("error", () => {});
    await events.waitUntilReady();
    // Ready is said before it listens: BullMQ asks for what comes after its first question, and that one is still on its way.
    const hears = Promise.withResolvers<void>();
    events.once("paused", () => hears.resolve());
    const asks = setInterval(() => void queue.pause(), 20);
    await hears.promise;
    clearInterval(asks);
    await queue.resume();
    void worker.run();
  });
  afterAll(async () => {
    stop();
    await worker.close();
    await queue.obliterate({ force: true });
    await Promise.all([queue.close(), events.close()]);
    redis.disconnect();
  });
  const runs = () => heard.flatMap((one) => ("run" in one ? [one.run] : []));
  const until = async (is: () => boolean) => {
    for (let i = 0; i < 400 && !is(); i++) await Bun.sleep(10);
    if (!is()) throw new Error(`It never came: ${JSON.stringify(heard)}`);
  };
  /** Adds one, and gives its runs once there are as many. */
  async function ends(many: number, name: string, work: (job: Job, token?: string) => unknown, options: object = {}) {
    does.set(name, work);
    const { id } = await asked(() => queue.add(name, {}, options));
    const mine = () => runs().filter((one) => one.id === `${NAME}:${id}`);
    await until(() => mine().length >= many);
    return mine();
  }

  test("observed as it is made, with nothing in its options, and with jobs that wait for it already", async () => {
    const name = `${NAME}-one-step`;
    const { observe } = vigieBullMQ();
    const orders = observe(new Queue(name, { connection }));
    const { length } = heard;
    await asked(() => orders.addBulk(Array.from({ length: 20 }, (_, at) => ({ name: "print", data: { at } }))));
    const prints = observe(new Worker(name, async () => {}, { connection }));
    const mine = () => heard.slice(length).flatMap((one) => ("run" in one && one.run.queue === name ? [one.run] : []));
    await until(() => mine().length === 20);
    expect(new Set(mine().map(({ outcome, cause }) => `${outcome} ${cause}`))).toEqual(new Set([`done ${ASKED.trace}`]));
    await prints.close();
    await orders.obliterate({ force: true });
    await orders.close();
  });

  test("a run says its name, its try, who asked for it and how long it was ready", async () => {
    const [first, second, ...more] = await ends(2, "print", async ({ attemptsMade }) => {
      // Long enough for Redis to say when it was ready, on a busy machine too.
      await Bun.sleep(200);
      if (!attemptsMade) throw Object.assign(new Error("No paper"), { code: "NO_PAPER" });
    }, { attempts: 2, backoff: 150 });
    expect(more).toEqual([]);
    expect(first).toMatchObject({ adapter: "@vigiejs/sdk/bullmq", is: "job", name: "print", queue: NAME, attempt: 1, outcome: "failed", reason: "NO_PAPER", last: false, cause: ASKED.trace, event: { error: { name: "Error", message: "No paper", code: "NO_PAPER", stack: expect.stringContaining("bullmq.test.ts") }, user: { id: "u_1" }, task: { retryAt: expect.any(String) } } });
    expect(second).toMatchObject({ attempt: 2, outcome: "done", cause: ASKED.trace });
    // It was put off for 150 ms, and that is no wait.
    expect(second!.waitMs).toBeWithin(0, 100);
    const { queued } = heard.find((one) => "queued" in one && one.queued.id === first!.id) as { queued: { name: string; readyAt?: Date } };
    expect(queued.name).toBe("print");
    expect(queued.readyAt).toBeUndefined();
  });

  test("the step of a try that failed is in error, also when BullMQ will try again", async () => {
    const sent = new InMemorySpanExporter();
    const spans = new SimpleSpanProcessor({ exporter: sent });
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [spans] }));
    weFollow(true);
    try {
      await ends(2, "fold", ({ attemptsMade }) => { if (!attemptsMade) throw new Error("No paper"); }, { attempts: 2 });
      await spans.forceFlush();
      const steps = sent.getFinishedSpans().filter(({ attributes }) => attributes["task.kind"] === "fold");
      expect(steps.map(({ status }) => status)).toEqual([{ code: 2, message: "No paper" }, { code: 0 }]);
    } finally {
      weFollow(false);
      for (const each of [context, trace]) each.disable();
    }
  });

  test("one that is given up at its first try says so, whatever it may try", async () => {
    expect(await ends(1, "void", () => { throw new UnrecoverableError("No address"); }, { attempts: 5 })).toMatchObject([{ attempt: 1, outcome: "failed", last: true }]);
  });

  test("one that says it was refused stays refused, and is a failed job of BullMQ", async () => {
    let one: Job | undefined;
    const all = await ends(1, "store", (job) => run("results.store", (tools) => { one = job; tools.deny("ACCOUNT_MISMATCH"); throw new UnrecoverableError("Another account"); }), { attempts: 5 });
    expect(all).toMatchObject([{ outcome: "denied", reason: "ACCOUNT_MISMATCH", last: true, event: { outcome: "denied", taskOutcome: { type: "FAILED", code: "ACCOUNT_MISMATCH" } } }]);
    expect(await one!.getState()).toBe("failed");
  });

  test("one that puts itself back has not failed", async () => {
    const all = await ends(2, "wait", async (job, token) => {
      if ((job as unknown as { attemptsStarted: number }).attemptsStarted > 1) return;
      await job.moveToDelayed(Date.now() + 20, token);
      throw new DelayedError();
    });
    expect(all).toMatchObject([{ attempt: 1, outcome: "later", reason: "PUT_BACK" }, { attempt: 2, outcome: "done" }]);
  });

  test("one whose lock is gone has no end, for somebody else has it", async () => {
    does.set("lost", async (job) => void (await redis.del(`bull:${NAME}:${job.id}:lock`)));
    const { id } = await queue.add("lost", {});
    await ends(1, "after", () => {});
    expect(runs().filter((one) => one.id === `${NAME}:${id}`)).toEqual([]);
    expect(heard.filter((one) => "begun" in one && one.begun.id === `${NAME}:${id}`)).toHaveLength(1);
  });

  test("the queue itself: a lock that could not be kept, an end that could not be written, and an outage", async () => {
    // Redis behind a door that can be closed.
    const door = () => Bun.listen<{ to?: Socket; first: Uint8Array[] }>({
      hostname: "127.0.0.1", port: at,
      socket: {
        async open(socket) {
          socket.data = { first: [] };
          const to = await Bun.connect({ hostname: host, port: connection.port, socket: { data: (_, bytes) => void socket.write(bytes), close: () => void socket.end() } });
          socket.data.to = to;
          for (const bytes of socket.data.first) to.write(bytes);
        },
        data: (socket, bytes) => void (socket.data.to ? socket.data.to.write(bytes) : socket.data.first.push(bytes.slice())),
        close: (socket) => void socket.data.to?.end(),
      },
    });
    let at = 0;
    let open = door();
    at = open.port;
    const said: Record<string, any>[] = [];
    const own = recorder();
    recordWith({ ...own, open: (fields) => { const log = own.open(fields); return { ...log, emit: () => { const event = log.emit(); said.push(event as Record<string, unknown>); return event; } }; } });
    const name = `${NAME}-away`;
    const others = vigieBullMQ();
    const theirs = new Queue(name, { connection });
    const slow = new Worker(name, async () => { await redis.del(`bull:${name}:1:lock`); await Bun.sleep(400); }, { connection: { ...connection, port: at, retryStrategy: () => 50 }, telemetry: others, autorun: false, lockDuration: 300, lockRenewTime: 100, stalledInterval: 60_000 });
    others.observe(slow);
    slow.on("error", () => {});
    try {
      await slow.waitUntilReady();
      void slow.run();
      await theirs.add("print", {});
      const lost = () => said.find(({ action, lost }) => action === "task.lost" && lost.task === `${name}:1`);
      await until(() => Boolean(lost()));
      expect(lost()).toMatchObject({ level: "warn", message: "print ended and its result was not kept: its lock had run out", lost: { task: `${name}:1`, why: "its lock had run out" }, heartbeat: { why: "its lock was not there any more" } });
      open.stop(true);
      await Bun.sleep(1_300);
      expect(said.filter(({ action }) => action === "queue.down")).toMatchObject([{ level: "error", queue: name, message: expect.stringMatching(new RegExp(`^The queue ${name} cannot be reached: (?:the connection was closed|Error, ECONN)`)) }]);
      open = door();
      await until(() => said.some(({ action }) => action === "queue.back"));
      expect(said.filter(({ action }) => action === "queue.back")).toMatchObject([{ queue: name, outage: { ms: expect.any(Number) } }]);
    } finally {
      recordWith(own);
      await slow.close();
      await theirs.obliterate({ force: true });
      await theirs.close();
      open.stop(true);
    }
  }, 20_000);

  test("what the work says with vigie.run fills the same run, and what it asks for knows it", async () => {
    let child: string | undefined;
    const [one, ...more] = await ends(1, "bill", () => run("invoices.print", async (tools) => { child = (await queue.add("mail", {})).id; tools.skip("ALREADY_PAID"); }));
    expect(more).toEqual([]);
    expect(one).toMatchObject({ outcome: "skipped", reason: "ALREADY_PAID", event: { operation: "invoices.print", outcome: "skipped", taskOutcome: { code: "ALREADY_PAID" } } });
    await until(() => runs().some(({ id }) => id === `${NAME}:${child}`));
    expect(runs().find(({ id }) => id === `${NAME}:${child}`)!.cause).toBe(String(one!.event.traceId));
  });

  test("those of a flow, of a list and of an app without telemetry are followed too", async () => {
    const plain = new Queue(NAME, { connection });
    const flow = new FlowProducer({ connection, telemetry });
    await asked(() => flow.add({ name: "parent", queueName: NAME, children: [{ name: "child", queueName: NAME }] }));
    await asked(() => queue.addBulk([{ name: "one", data: {} }, { name: "two", data: {} }]));
    await plain.add("plain", {});
    const names = ["child", "one", "parent", "plain", "two"];
    const mine = () => runs().filter(({ name }) => names.includes(name)).toSorted((a, b) => a.name.localeCompare(b.name));
    await until(() => mine().length === names.length);
    expect(mine().map(({ name, cause }) => [name, cause === ASKED.trace])).toEqual([["child", false], ["one", true], ["parent", false], ["plain", false], ["two", true]]);
    await Promise.all([plain.close(), flow.close()]);
  });

  test("a schedule that a request made is asked by nobody, each time", async () => {
    await asked(() => queue.upsertJobScheduler("s", { every: 60 }, { name: "tick" }));
    await until(() => runs().filter(({ name }) => name === "tick").length > 2);
    await queue.removeJobScheduler("s");
    expect(runs().filter(({ name }) => name === "tick").every(({ cause }) => cause === undefined)).toBe(true);
  });

  test("the app sees its own job, with nothing of ours in it", async () => {
    let seen: unknown;
    await ends(1, "mine", (job) => { seen = JSON.stringify(job.opts); }, { attempts: 3 });
    expect(seen).not.toContain("vigie:");
  });

  test("it says the ten cases of an adapter right", async () => {
    const wait = async (name: string, work: (job: Job, token?: string) => unknown, options: object = {}) => {
      does.set(name, work);
      const { id } = await queue.add(name, {}, { ...options });
      await until(() => heard.some((one) => "run" in one && one.run.id === `${NAME}:${id}` && one.run.outcome !== "later" && one.run.last !== false));
    };
    const checked = await checkAdapter({ name: "@vigiejs/sdk/bullmq", version: 1 }, {
      done: () => wait("c1", () => {}),
      failedThenDone: () => wait("c2", ({ attemptsMade }) => { if (!attemptsMade) throw new Error("busy"); }, { attempts: 2 }),
      failedForGood: () => wait("c3", () => { throw new Error("gone"); }),
      refused: "cannot",
      putOff: "cannot",
      noCause: () => wait("c4", () => {}),
      twoAtOnce: () => wait("c5", () => Bun.sleep(5)),
      vigieThrows: async () => {
        let ran = 0;
        does.set("c6", () => void ran++);
        await queue.add("c6", {});
        await until(() => ran > 0);
        await Bun.sleep(50);
        return ran;
      },
      stopped: async () => {
        let has = false;
        does.set("c7", () => ((has = true), Bun.sleep(300)));
        await queue.add("c7", {});
        await until(() => has);
      },
      unknown: "cannot",
    });
    expect(checked).toHaveLength(10);
  });
});
