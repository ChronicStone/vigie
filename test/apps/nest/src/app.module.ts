import { BullModule } from "@nestjs/bullmq";
import { type MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { OutboxModule, OutboxStorage } from "@nestjs/outbox";
import { fromPg, PostgresOutboxStore } from "@nestjs/outbox/postgres";
import { VigieModule } from "@vigiejs/nestjs";
import { CustomerMiddleware } from "./customer.middleware.js";
import { pool } from "./database.js";
import { OrdersController } from "./orders.controller.js";
import { Parcels, ShipParcel } from "./parcels.js";

@Module({
  imports: [
    VigieModule.forRoot(),
    BullModule.forRoot({ connection: { url: process.env.REDIS_URL } }),
    BullModule.registerQueue({ name: "parcels", defaultJobOptions: { attempts: 3, backoff: 300 } }),
    OutboxModule.forRoot({ relay: { pollInterval: 100 } }),
  ],
  controllers: [OrdersController],
  providers: [
    Parcels,
    ShipParcel,
    {
      provide: PostgresOutboxStore,
      inject: [OutboxStorage],
      useFactory: (storage: OutboxStorage) => new PostgresOutboxStore({ executor: fromPg(pool) }, storage),
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(CustomerMiddleware).forRoutes("*path");
  }
}
