import type { HttpContext } from "@adonisjs/core/http";
import type { NextFn } from "@adonisjs/core/types/http";
import { customer } from "#events";

export default class CustomerMiddleware {
  async handle({ request }: HttpContext, next: NextFn) {
    const customerId = request.plainCookie("customer", { encoded: false });
    if (customerId) customer.set({ customerId });
    await next();
  }
}
