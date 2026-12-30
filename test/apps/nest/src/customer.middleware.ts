import type { NestMiddleware } from "@nestjs/common";
import { customer } from "./events.js";

export class CustomerMiddleware implements NestMiddleware {
  use(req: { cookies: { customer?: string } }, _res: unknown, next: () => void) {
    const customerId = req.cookies.customer;
    if (customerId) customer.set({ customerId });
    next();
  }
}
