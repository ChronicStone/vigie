import type { HttpContext } from "@adonisjs/core/http";
import { checkout } from "#events";
import ShipParcel from "#jobs/ship_parcel";

export default class OrdersController {
  async store({ response, logger, evlog }: HttpContext) {
    const order = crypto.randomUUID();
    checkout.paid.emit({ order, total: 42 });
    await ShipParcel.dispatch({ order });
    evlog.set({ basket: { cups: 2 } });
    logger.info({ order }, "an order is taken");
    return response.created({ order });
  }
}
