/**
 * A shop on Nest with its outbox in Postgres, as `web` that only adds messages, or as a worker whose relay takes them. Vigie
 * is told nothing about the outbox: the two lines of the installer are all there is.
 */
import "@vigiejs/nestjs/register";
import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NonRetryableMessageError, OnOutboxMessage, Outbox, OutboxModule, OutboxStorage } from "@nestjs/outbox";
import { fromPg, PostgresOutboxStore } from "@nestjs/outbox/postgres";
import { setTimeout } from "node:timers/promises";
import { trace } from "@opentelemetry/api";
import { VigieModule } from "@vigiejs/nestjs";
import pg from "pg";

const [role, schema] = process.argv.slice(2);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

class Mailer {
  async receipt() {
    // What an app says leaves every five seconds: a crash in the middle of a long handler.
    if (role === "dies") await setTimeout(6_000).then(() => process.kill(process.pid, "SIGKILL"));
    await pool.query("SELECT 'receipt' AS sent");
  }
  sync() {
    throw new NonRetryableMessageError("No such order in the books");
  }
}
const on = (method, topic, consumer) => OnOutboxMessage(topic, { consumer })(Mailer.prototype, method, Object.getOwnPropertyDescriptor(Mailer.prototype, method));
on("receipt", ["order.paid", "order.later"], "mailer");
on("sync", "order.sync", "books");

class AppModule {}
Module({
  imports: [
    VigieModule.forRoot(),
    OutboxModule.forRoot({
      relay: { enabled: role !== "web", pollInterval: 50, lease: role === "dies" ? 8_000 : 1_500, publishTimeout: role === "dies" ? 7_000 : 500 },
      transports: { bus: { publish: async () => {} } },
      route: ({ topic }) => (topic === "order.export" ? "bus" : "local"),
    }),
  ],
  providers: [Mailer, { provide: PostgresOutboxStore, inject: [OutboxStorage], useFactory: (storage) => new PostgresOutboxStore({ executor: fromPg(pool), schema }, storage) }],
})(AppModule);

const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
app.enableShutdownHooks();
console.log("ready");

/** What the web does on each request: some rows of its own, and the messages, in one transaction. */
const request = (name, messages, fails) =>
  trace.getTracer("shop").startActiveSpan(name, async (span) => {
    const client = await pool.connect();
    await client.query("BEGIN");
    await app.get(Outbox).add(client, messages);
    await client.query(fails ? "ROLLBACK" : "COMMIT");
    client.release();
    span.end();
  });
for await (const line of (await import("node:readline")).createInterface({ input: process.stdin })) {
  const { name, messages, fails } = JSON.parse(line);
  await request(name, messages, fails);
  console.log("done");
}
