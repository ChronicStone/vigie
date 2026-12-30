import { Controller, Logger, Post } from "@nestjs/common";
import { Outbox } from "@nestjs/outbox";
import { pool } from "./database.js";
import { checkout } from "./events.js";

@Controller("orders")
export class OrdersController {
  private readonly logger = new Logger(OrdersController.name);
  constructor(private readonly outbox: Outbox) {}

  @Post()
  async pay() {
    const order = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await this.outbox.add(client, { topic: "order.paid", payload: { order } });
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    checkout.paid.emit({ order, total: 42 });
    this.logger.log({ message: "an order is taken", order });
    return { order };
  }
}
