import { event, money, text, vigie } from "@vigiejs/sdk";

export const customer = vigie.context({ customerId: text() });
export const checkout = vigie.events("checkout", {
  paid: event({ order: text(), total: money("EUR"), ...customer.fields }),
});
