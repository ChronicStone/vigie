/** A shop in Nest: what TypeScript would write of its decorators, by hand, so that nothing is built. */
import "@vigiejs/nestjs/register";
import "reflect-metadata";
import { BullModule, getQueueToken, Processor, WorkerHost } from "@nestjs/bullmq";
import { BadRequestException, Controller, Get, Inject, Logger, Module, NotFoundException, Param } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { metrics, trace } from "@opentelemetry/api";
import { useLogger as logOf, VigieModule } from "@vigiejs/nestjs";
import pg from "pg";

const { DATABASE_URL, REDIS_URL, CARRIER_URL } = process.env;
const db = new pg.Pool({ connectionString: DATABASE_URL, max: 1, idleTimeoutMillis: 0 });
await db.query("SELECT 1");
const { hostname: host, port, pathname } = new URL(REDIS_URL);
const connection = { host, port: Number(port), db: Number(pathname.slice(1)), maxRetriesPerRequest: null };
const sold = metrics.getMeter("shop").createCounter("shop.sold");

let shipped;
class Parcels extends WorkerHost {
  log = new Logger("Parcels");
  async process({ data }) {
    await db.query("SELECT $1::int AS shipped", [data.order]);
    this.log.log("a parcel is sent");
    shipped?.();
  }
}
Processor("parcels")(Parcels);

const does = {
  async read() {
    const { rows } = await db.query("SELECT $1::text AS cup", ["blue"]);
    const { status } = await fetch(`${CARRIER_URL}/labels/7?key=s3cret`);
    logOf().set({ order: { id: "o_7", cups: 2 } });
    return { ...rows[0], status };
  },
  async said() {
    sold.add(2, { cup: "blue" });
    return trace.getTracer("shop").startActiveSpan("wrap the cup", async (span) => {
      span.setAttribute("paper", "blue").addEvent("folded", { times: 3 });
      span.end();
      return "wrapped";
    });
  },
  async ship({ queue }) {
    const done = new Promise((next) => (shipped = next));
    await queue.add("ship", { order: 7 });
    await done;
    return "shipped";
  },
  async missing() {
    throw new NotFoundException("Ann has no order 9");
  },
  async wrong() {
    throw new BadRequestException(["cups must be a number"]);
  },
  async broken() {
    return db.query("SELECT * FROM nowhere");
  },
};
class Orders {
  log = new Logger("Orders");
  constructor(queue) {
    this.queue = queue;
  }
  async does(what) {
    this.log.log({ message: "asked", what });
    return does[what](this);
  }
}
Inject(getQueueToken("parcels"))(Orders, undefined, 0);
Param("what")(Orders.prototype, "does", 0);
Get(":what")(Orders.prototype, "does", Object.getOwnPropertyDescriptor(Orders.prototype, "does"));
Controller("does")(Orders);

class Shop {}
Module({ imports: [VigieModule.forRoot({ ignore: { paths: ["/quiet"] } }), BullModule.forRoot({ connection }), BullModule.registerQueue({ name: "parcels" })], controllers: [Orders], providers: [Parcels] })(Shop);
const app = await NestFactory.create(Shop);
app.enableShutdownHooks();
await app.listen(0, "127.0.0.1");
await app.get(Parcels).worker.waitUntilReady();
console.log(`HERE ${JSON.stringify({ nest: app.getHttpServer().address().port })}`);
