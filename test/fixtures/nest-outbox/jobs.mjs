/**
 * A shop on Nest whose work starts by itself: a cron adds a message to the outbox, its handler adds a job to BullMQ, and the
 * job is done. Its code says nothing to Vigie: the two lines of the installer are all there is.
 */
import "@vigiejs/nestjs/register";
import "reflect-metadata";
import { BullModule, getQueueToken, Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { OnOutboxMessage, Outbox, OutboxModule, OutboxStorage } from "@nestjs/outbox";
import { fromPg, PostgresOutboxStore } from "@nestjs/outbox/postgres";
import { Cron, Interval, ScheduleModule, SchedulerRegistry, Timeout } from "@nestjs/schedule";
import { VigieModule } from "@vigiejs/nestjs";
import { CronJob } from "cron";
import pg from "pg";

const schema = process.argv[2];
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const on = (type, method, decorate) => decorate(type.prototype, method, Object.getOwnPropertyDescriptor(type.prototype, method));

class Carts {
  swept = false;
  constructor(outbox) {
    this.outbox = outbox;
  }
  /** Finds one cart, the first time. */
  async sweep() {
    if (this.swept) return;
    this.swept = true;
    const client = await pool.connect();
    await client.query("BEGIN");
    await this.outbox.add(client, { id: "m-cart", topic: "cart.left", payload: { cart: "c_1" } });
    await client.query("COMMIT");
    client.release();
  }
  refresh() {}
  nightly() {}
  warm() {
    throw new Error("No prices to warm");
  }
}
on(Carts, "sweep", Cron("* * * * * *"));
on(Carts, "refresh", Interval(400));
on(Carts, "nightly", Cron("0 30 2 * * 1-5", { timeZone: "Europe/Paris" }));
on(Carts, "warm", Timeout(50));

Inject(Outbox)(Carts, undefined, 0);

class Reminders {
  constructor(mails) {
    this.mails = mails;
  }
  async remind({ cart }) {
    await this.mails.add("remind", { cart }, { attempts: 2, backoff: 100 });
  }
}
on(Reminders, "remind", OnOutboxMessage("cart.left", { consumer: "reminders" }));

Inject(getQueueToken("mails"))(Reminders, undefined, 0);

class SendMail extends WorkerHost {
  async process(job) {
    await pool.query("SELECT 'mail' AS sent");
    if (job.attemptsMade === 0) throw new Error("Mailbox busy");
  }
}
Processor("mails")(SendMail);
class CountStock extends WorkerHost {
  async process() {}
}
Processor("stock")(CountStock);
/** The queue has a clock of its own, in Redis. */
class Stock {
  constructor(queue) {
    this.queue = queue;
  }
  onModuleInit() {
    return this.queue.upsertJobScheduler("hourly", { pattern: "0 * * * *", tz: "UTC" });
  }
}
Inject(getQueueToken("stock"))(Stock, undefined, 0);

class AppModule {}
Module({
  imports: [
    VigieModule.forRoot(),
    ScheduleModule.forRoot(),
    BullModule.forRoot({ connection: { url: process.env.REDIS_URL }, prefix: schema }),
    BullModule.registerQueue({ name: "mails" }, { name: "stock" }),
    OutboxModule.forRoot({ relay: { pollInterval: 50 } }),
  ],
  providers: [
    Carts,
    Reminders,
    SendMail,
    CountStock,
    Stock,
    { provide: PostgresOutboxStore, inject: [OutboxStorage], useFactory: (storage) => new PostgresOutboxStore({ executor: fromPg(pool), schema }, storage) },
  ],
})(AppModule);

const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
app.enableShutdownHooks();
/** Made while it runs. */
const sync = CronJob.from({ cronTime: "*/1 * * * * *", onTick: async () => void (await pool.query("SELECT 'sync' AS did")) });
app.get(SchedulerRegistry).addCronJob("rates.sync", sync);
sync.start();
console.log("ready");
