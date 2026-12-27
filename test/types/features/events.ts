import { vigie, choice, count, text } from "@vigiejs/sdk";
/** Said once, where the app reads who is there. Every request, job, page and event then carries it. */
export const customer = vigie.context({ customerId: text(), plan: choice(["free", "team", "company"]), seats: count().optional() });
