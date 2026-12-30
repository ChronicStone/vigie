/**
 * Six small apps of one shop, each written as its docs say, installed from what npm would get, and followed by a real Vigie:
 *
 *     bun run test:apps          # all, one after the other
 *     bun run test:apps -t hono
 *     PART=1/3 bun run test:apps  # a third of them, for a CI that runs the parts beside each other
 *     ON=bun bun run test:apps    # with Bun, what is started with Node.js. Nitro 2 does not close there, so Nuxt loses the job in hand
 *
 * Needs ClickHouse, Chrome, and what each app has beside it: Redis, Postgres, the program of Inngest (`VIGIE_TEST_INNGEST`).
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { type Browser, chromium } from "playwright-core";
import { type App, pack, prepare } from "./run/app.ts";
import { clockOf, factsOf, type Facts, metricsOf, read, type Seen } from "./run/facts.ts";
import { startParcelo } from "./run/parcelo.ts";
import { arrive } from "./run/pay.ts";
import { type Need, openStores } from "./run/stores.ts";
import { startVigie, type Vigie } from "./run/vigie.ts";

let vigie: Vigie;
let browser: Browser;
let packed: string;
beforeAll(async () => {
  [vigie, browser] = await Promise.all([startVigie(), chromium.launch({ channel: "chrome" })]);
  packed = pack();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await vigie?.stop();
  if (packed) rmSync(packed, { recursive: true, force: true });
}, 60_000);

const EXPECTED: Facts = {
  "the page and its request": "one trace",
  "the request": "answered 201",
  "whom the request is for": "the customer",
  "the event of the payment": "in the request, for the customer",
  "what its logger wrote": "in the request",
  "what evlog says of the request": "nothing",
  "what asked for the job": "the request",
  "the tries of the job": "failed, not the last, then done",
  "their numbers": "1, 2",
  "one id for all tries": "yes",
  "each said that it began": "yes",
  "whom the job is for": "the customer",
  "how long it waited": "unknown, unknown",
  "what the carrier answered": "503, then 201",
  "the calls are in their try": "yes",
  "the note that a model wrote": "none",
  "another customer in it": "never",
};
/** The one that was in hand when the app was told to stop. The carrier takes its time, and refuses nothing. */
const IN_HAND: Partial<Facts> = { "the tries of the job": "done", "their numbers": "1", "how long it waited": "unknown", "what the carrier answered": "201" };

/** A clock asks again for a task the next time it is due, and that is no other try: nobody knows whether there is one, nor since when it could have begun. */
const CLOCK: ReturnType<typeof clockOf> = {
  "how it ended": "failed, then done",
  "it said that it began": "yes, then yes",
  "how long it waited": "unknown, then unknown",
  "who asked for it": "nobody, then nobody",
  "how long it took": "known, then known",
  "what the carrier answered in it": "503, then 201",
};

/** How an app that was told to stop may end: 143 is what Next.js says of it. */
const CLEAN = new Set<unknown>([0, 143, "SIGTERM"]);

const NOTED: Partial<Facts> = { "the note that a model wrote": "answered, followed to its last word" };

/** What is not the same everywhere, and why. */
const APPS: Record<string, { /** Its folder, when its name is another. */ folder?: string; isOnBun?: true; /** Followed by `@vigiejs/web` alone, which measures no process. */ isUnmeasured?: true; needs?: Need[]; paid?: Partial<Facts>; inHand?: Partial<Facts>; /** The name of a task that a clock starts. */ clock?: string; clocked?: Partial<typeof CLOCK>; /** Where one asks for it, when its clock is not that of the app. */ rings?: string; /** Nobody stops it: its host lets what is in hand be done. */ isHosted?: true }> = {
  /** Its queue is a table that nothing follows: `vigie.run` and `vigie.carrier` say it. It writes with LogTape. A model writes a note for each parcel, word by word. */
  hono: { paid: NOTED },
  "hono on Bun": { folder: "hono", isOnBun: true, paid: NOTED },
  /**
   * On Cloudflare, by the program that runs a Worker on one's own machine. Its queue never says which try is the last. Nothing follows `fetch` there: a call says itself
   * what it is, and the carrier is not told which trace it is in. Its `console` is kept by Cloudflare, so what it says goes through `vigie.drain`.
   */
  workers: {
    paid: { "the tries of the job": "failed, then done", "what the carrier answered": "503, then ok", "the calls are in their try": "no" },
    inHand: { "what the carrier answered": "ok" },
    clock: "parcels.collect",
    clocked: { "what the carrier answered in it": "503, then ok" },
    rings: "/cdn-cgi/handler/scheduled?cron=0+6+*+*+*",
    isHosted: true,
  },
  /** BullMQ writes down when a job was asked for, and not since when its next try could begin. */
  nest: {
    needs: ["redis", "postgres"],
    paid: { "what asked for the job": "the request, through order.paid (done)", "how long it waited": "known, unknown" },
    inHand: { "how long it waited": "known" },
  },
  /** It writes with the logger of Adonis, and with an evlog of its own: `app/log.ts`. */
  adonis: { needs: ["redis"], paid: { "how long it waited": "known, known", "what evlog says of the request": "on the request" }, inHand: { "how long it waited": "known" } },
  /** It writes with tslog. Its worker is another process. BullMQ says how long a job was ready only to who listens to its events. */
  start: { needs: ["redis"], clock: "parcels:collect", clocked: { "what the carrier answered in it": "unknown, then unknown" } },
  /** Its jobs wait at Inngest, another company, which hears of the request and of no customer. It writes with evlog. */
  next: { isUnmeasured: true, needs: ["inngest"], paid: { "whom the job is for": "unknown", "what evlog says of the request": "on the request" } },
  /** It writes with consola, which has the fields in its words. Its clock asks the carrier to come, every two seconds. */
  nuxt: { isUnmeasured: true, needs: ["redis"], clock: "parcels:collect" },
};

async function until(what: string, is: () => unknown | Promise<unknown>, { most = 20_000, every = 50 } = {}) {
  const end = Date.now() + most;
  while (!(await is())) {
    if (Date.now() > end) throw new Error(`Waited ${most / 1_000} s, and never: ${what}`);
    await Bun.sleep(every);
  }
}

/** By their place in the list, so that no app is in no part. */
const [part, parts] = (process.env.PART ?? "1/1").split("/").map(Number) as [number, number];
const mine = Object.entries(APPS).filter((_, index) => index % parts === part - 1);

for (const [name, { folder = name, isOnBun = process.env.ON === "bun", needs = [], paid = {}, inHand = {}, clock, clocked = {}, rings, isHosted, isUnmeasured }] of mine)
  test(`${name}: what a customer pays is followed from the page to the parcel`, async () => {
    const parcelo = startParcelo();
    const stores = await openStores(folder, needs);
    let app: App | undefined;
    try {
      app = await prepare(folder, packed, { VIGIE_URL: vigie.url, PARCELO_URL: parcelo.url, ...stores.env, /* As Nitro says of it. */ ...(isOnBun && { NITRO_PRESET: "bun" }) }, isOnBun);
      await app.start();
      const { url } = app;
      await stores.meet(url);

      const two = await Promise.all(["c_ada", "c_bob"].map((customer) => arrive(browser, url, customer)));
      const orders = await Promise.all(two.map((one) => one.pay()));
      await until("both parcels are sent", () => orders.every(({ order }) => parcelo.tracesOf(order).length > 1));

      if (rings) for (let i = 0; i < 2; i++) await fetch(`${url}${rings}`);
      if (clock) await until("the carrier is asked to come twice", () => parcelo.pickups() > 1);

      const third = await arrive(browser, url, "c_cyd");
      parcelo.slow();
      const last = await third.pay();
      await until("the carrier is asked for the third", () => parcelo.tracesOf(last.order).length);
      await Promise.all([...two, third].map((one) => one.leave()));
      const stopped = isHosted ? undefined : await app.stop();

      const all = [...orders, last];
      const wanted = [...orders.map(() => ({ ...EXPECTED, ...paid })), { ...EXPECTED, ...paid, ...IN_HAND, ...inHand }];
      const facts = (seen: Seen) => all.map((one) => factsOf(seen, one, parcelo));
      // Nothing more leaves the app: it is gone. Vigie writes the line of a request that has none after ten seconds, once it is sure that none comes.
      await until("", async () => Bun.deepEquals(facts(await read(vigie, `shop-${folder}`)), wanted), { most: 14_000, every: 1_000 }).catch(() => {});
      const { codes } = stopped ?? (await app.stop());
      const seen = await read(vigie, `shop-${folder}`);
      if (process.env.SAY) console.log(JSON.stringify(seen, null, 1), app.lines());
      expect(facts(seen)).toEqual(wanted);
      if (clock) expect(clockOf(seen, clock)).toEqual({ ...CLOCK, ...clocked });
      // What the process holds and uses is a metric, which no line and no step of the shop says.
      if (!isHosted && !isUnmeasured) expect(await metricsOf(vigie, `shop-${folder}`)).toEqual(["process.cpu.time", "process.cpu.utilization", "process.memory.usage"]);
      expect({ codes: Object.values(codes).filter((code) => !CLEAN.has(code)), said: app.lines().match(/^.*(\[vigie\]|vigie:).*$/gm) }).toEqual({ codes: [], said: null });
    } catch (error) {
      if (app) console.error(app.lines().slice(-4_000));
      throw error;
    } finally {
      app?.remove();
      await parcelo.stop();
      await stores.drop();
    }
  }, 180_000);
