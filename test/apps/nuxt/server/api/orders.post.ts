import { consola } from "consola";

const logger = consola.withTag("orders");

export default defineEventHandler(async (event) => {
  const order = crypto.randomUUID();
  checkout.paid.emit({ order, total: 42 });
  await parcels.add("ship", { order });
  logger.info("an order is taken", { order });
  setResponseStatus(event, 201);
  return { order };
});
