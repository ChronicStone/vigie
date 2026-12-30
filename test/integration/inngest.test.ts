/** Real functions of Inngest, on its own server: `VIGIE_TEST_INNGEST` is where its program is, of github.com/inngest/inngest/releases. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Inngest, Middleware, NonRetriableError } from "inngest";
import { serve } from "inngest/edge";
import { checkAdapter } from "../../sdk/check.ts";
import { vigieInngest } from "../../sdk/inngest.ts";
import { hear, type RunSeen } from "../../sdk/recorder.ts";
import { within } from "../../sdk/runtime.ts";
import { freePort } from "./command.ts";
import { startInngest } from "./inngest-server.ts";

const { VIGIE_TEST_INNGEST } = process.env;
const ASKED = { trace: "c7".repeat(16), user: "u_1" };
const asked = <T>(work: () => T, context: Record<string, unknown> = {}) => within({ ...ASKED, span: "c7".repeat(8), context }, work);
type Work = (told: { attempt: number; step: { run(id: string, work: () => unknown): Promise<unknown> } }) => unknown;

describe.skipIf(!VIGIE_TEST_INNGEST)("the functions of Inngest", () => {
  const baseUrl = `http://127.0.0.1:${freePort()}`;
  const does = new Map<string, Work>();
  /** By the name of its work: told when Inngest is done with it, for good. */
  const over = new Map<string, () => void>();
  const isOver = ({ ctx }: { ctx: { event: { data: { work: string } } } }) => over.get(ctx.event.data.work)?.();
  class Ends extends Middleware.BaseMiddleware {
    readonly id = "ends";
    onRunComplete(of: Middleware.OnRunCompleteArgs) { isOver(of as never); }
    onRunError(of: Middleware.OnRunErrorArgs) { if (of.isFinalAttempt) isOver(of as never); }
  }
  const shop = new Inngest({ id: "shop", isDev: true, baseUrl, middleware: [vigieInngest(), Ends] });
  const print = shop.createFunction({ id: "print", triggers: [{ event: "shop/paid" }], retries: 1 }, async ({ event, attempt, step }) => does.get(event.data.work as string)!({ attempt, step: step as never }));
  const app = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: serve({ client: shop, functions: [print] }) });
  let server: Awaited<ReturnType<typeof startInngest>>;
  const heard: RunSeen[] = [];
  const stop = hear((seen) => void ("run" in seen && heard.push(seen.run)));
  beforeAll(async () => {
    server = await startInngest(baseUrl);
    await server.meet(app.url.origin);
  }, 30_000);
  afterAll(() => {
    stop();
    server.stop();
    void app.stop(true);
  });
  /** Sends the event of it, and ends once Inngest is done with it. */
  async function play(work: Work, send: (event: { name: string; data: { work: string } }) => Promise<unknown> = (event) => shop.send(event)) {
    const name = crypto.randomUUID();
    does.set(name, work);
    const done = new Promise<void>((resolve) => over.set(name, resolve));
    const from = heard.length;
    await send({ name: "shop/paid", data: { work: name } });
    await done;
    await Bun.sleep(20);
    return heard.slice(from);
  }
  const busy = ({ attempt }: { attempt: number }) => { if (!attempt) throw new Error("busy"); };

  test("say what an adapter has to say", async () => {
    await checkAdapter({ name: "@vigiejs/sdk/inngest", version: 1 }, {
      done: () => play(() => {}),
      failedThenDone: () => play(busy),
      failedForGood: () => play(() => { throw new NonRetriableError("gone"); }),
      refused: "cannot",
      putOff: "cannot",
      noCause: () => play(() => {}),
      twoAtOnce: () => play(() => Bun.sleep(5)),
      vigieThrows: async () => { let ran = 0; await play(() => void ran++); return ran; },
      stopped: "cannot",
      unknown: async () => (await play(() => {}), ["wait"]),
    });
  }, 60_000);

  test("a step is a run of its own at each try, never when it is only read again, and the function ends once", async () => {
    const runs = await asked(() => play(async ({ step }) => {
      const label = await step.run("label", () => { const tries = (counted += 1); if (tries === 1) throw new Error("busy"); return "label"; });
      await step.run("send", () => label);
    }));
    const of = runs.map(({ name, attempt, outcome, last }) => ({ name, attempt, outcome, last }));
    expect(of).toEqual([
      { name: "print/label", attempt: 1, outcome: "failed", last: false },
      { name: "print/label", attempt: 2, outcome: "done", last: undefined },
      { name: "print/send", attempt: 1, outcome: "done", last: undefined },
      { name: "print", attempt: 1, outcome: "done", last: undefined },
    ]);
    expect(new Set(runs.map(({ id }) => id)).size).toBe(3);
    expect(runs.map(({ cause }) => cause)).toEqual(Array(4).fill(ASKED.trace));
  }, 30_000);
  let counted = 0;

  test("an event that Inngest would refuse for what goes with it is sent all the same", async () => {
    const long = await asked(() => play(() => {}), { note: "n".repeat(600) });
    expect(long[0]!.cause).toBe(ASKED.trace);
    const full = await asked(() => play(() => {}, (event) => shop.send({ ...event, meta: { sessions: { a: 1, b: 2, c: 3, d: 4, e: 5 } } })));
    expect(full.map(({ outcome, cause }) => ({ outcome, cause }))).toEqual([{ outcome: "done", cause: undefined }]);
  }, 30_000);
});
