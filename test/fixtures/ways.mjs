/** What the shops of `ways` do, in the words of whatever logger they have. `WAY`: evlog, pino or none. */
import { Readable } from "node:stream";
import { createError, createLogger, initLogger } from "evlog";

const { WAY, DROPS, ENDS } = process.env;
const isEvlog = WAY === "evlog";
const isPino = WAY === "pino";
if (isEvlog) initLogger({ pretty: false, silent: true, drain() {}, env: { service: "shop-api", environment: "production" }, ...(DROPS && { sampling: { rates: { info: 0 } } }) });

const flat = (fields) => Object.fromEntries(Object.entries(fields).flatMap(([name, value]) => (typeof value === "object" ? Object.entries(value).map(([key, one]) => [`${name}.${key}`, one]) : [[name, value]])));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const nobody = { info() {}, warn() {}, error() {} };

/** `evlogs`: the logger of the work that goes on. `pino`: gives the one of the app. `storage`: where evlog keeps its own. */
export function shop({ sdk: { count, flag, text, vigie }, runJob, evlogs, pino, storage }) {
  /** What this app puts on its requests and its jobs when its logger writes lines alone, or when it has none. */
  const about = vigie.context({ "order.id": count(), "order.total": count(), "order.paid": flag(), buyer: text(), "receipt.pages": count() });
  const log = () => {
    if (isEvlog) return evlogs();
    const say = isPino ? pino() : nobody;
    return {
      set: (fields) => about.set(flat(fields)),
      info: (message, fields = {}) => say.info(fields, message),
      warn: (message, fields = {}) => say.warn(fields, message),
      error: (error, fields = {}) => say.error({ ...fields, err: error }, error.message),
      audit: (audit) => say.info({ audit }, "audit"),
    };
  };
  /** One event for each piece of work. */
  const inLog = async (operation, work) => {
    if (!isEvlog) return work();
    const own = createLogger({ operation });
    try {
      return await storage.run(own, work);
    } catch (error) {
      own.error(error);
      throw error;
    } finally {
      own.emit();
    }
  };
  const job = (attempt, work) => runJob({ kind: "receipts.print", id: "r_1", attempt, queue: "receipts", key: "order:7" }, work);
  const paths = {
    "/orders/7"() {
      log().set({ order: { id: 7, total: 1200 }, buyer: "ada@shop.example" });
      log().set({ order: { paid: true } });
      log().info("stock read", { stock: 3 });
    },
    "/broken"() {
      log().set({ order: { id: 8 } });
      throw createError({ message: "The bank did not answer", status: 502, code: "BANK_AWAY", why: "It was away for 3 s", fix: "Try again", link: "https://shop.example/bank" });
    },
    "/refused"() {
      throw createError({ message: "Ada Lovelace has this number", status: 409, code: "TAKEN", why: "It is hers" });
    },
    "/caught": () => log().error(createError({ message: "No receipt", why: "The printer is off", fix: "Turn it on" }), { receipt: "r_1" }),
    "/warned": () => log().warn("Stock is low", { stock: 1 }),
    "/refund": () => log().audit({ action: "order.refund", actor: { type: "user", id: "u_1" }, target: { type: "order", id: "7" } }),
    "/quiet"() {},
    async "/jobs"() {
      const print = () => log().set({ receipt: { pages: 2 } });
      await job(1, () => inLog("receipts.print", () => {
        print();
        throw createError({ message: "No paper", why: "The tray is empty", fix: "Fill it" });
      })).catch(() => {});
      await job(2, () => inLog("receipts.print", () => (print(), log().info("printed"))));
    },
    ...(isEvlog && {
      "/named": () => log().set({ operation: "orders.open", order: { id: 9 } }),
      async "/warm"() {
        log().set({ order: { id: 10 } });
        await log().fork("orders.warm", () => log().set({ warmed: 2 }));
        await new Promise((done) => setTimeout(done, 20));
      },
      // Two parts, each with an event of its own, and then the one of the whole.
      "/parts": () => job(3, () => inLog("receipts.all", async () => {
        for (const part of [1, 2]) await inLog(`receipts.part-${part}`, () => log().set({ part }));
        log().set({ receipt: { pages: 5 } });
        log().warn("Ink is low");
      })),
      // Of nobody's request, and with no words.
      "/apart": () => setTimeout(() => (createLogger({ operation: "stock.count", rows: 3 }).emit(), createLogger({ desk: "till", rows: 4 }).emit()), 150),
    }),
  };
  /** With ENDS: what the app knows of a request at its very end, when it is answered, left before that, in pieces, and left in the middle. */
  const left = new AbortController();
  const ends = {
    "/pay": () => log().set({ order: { id: 1 } }),
    async "/left"() {
      log().set({ order: { id: 2 } });
      setTimeout(() => left.abort(), 20);
      await pause(150);
    },
    "/pieces"() {
      const mine = log();
      return Readable.from((async function* () {
        for (const piece of ["a", "b", "c"]) yield (await pause(40), piece);
        mine.set({ order: { id: 3 } });
      })(), { objectMode: false });
    },
    "/half"() {
      const mine = log();
      mine.set({ order: { id: 4 } });
      return Readable.from((async function* () {
        for (;;) yield (await pause(20), "tick");
      })(), { objectMode: false });
    },
  };
  async function askEnds(port) {
    const heard = process.env.TEST ? vigie.test() : undefined;
    const at = `http://127.0.0.1:${port}`;
    for (const path of ["/pay", "/pieces"]) await (await fetch(at + path)).text();
    await fetch(`${at}/left`, { signal: left.signal }).catch(() => {});
    const stop = new AbortController();
    await (await fetch(`${at}/half`, { signal: stop.signal })).body.getReader().read();
    stop.abort();
    await pause(400);
    if (heard) console.log(`HEARD ${JSON.stringify({ requests: heard.requests, runs: heard.runs, lines: heard.lines })}`);
  }
  if (ENDS) return { paths: ends, ask: askEnds };
  /** Asks for each of them. With TEST there is no address of a Vigie, and what a test hears is printed. */
  async function ask(port) {
    const heard = process.env.TEST ? vigie.test() : undefined;
    for (const path of Object.keys(paths)) await fetch(`http://127.0.0.1:${port}${path}`);
    if (heard) console.log(`HEARD ${JSON.stringify({ requests: heard.requests, runs: heard.runs, lines: heard.lines })}`);
    await new Promise((done) => setTimeout(done, 300));
  }
  return { paths, ask };
}
