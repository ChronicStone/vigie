import { customer } from "./events.ts";
type Http = { auth: { user: { company: { id: string; plan: "free" | "team" | "company"; seats: number } } } };
/** The middleware that already reads the customer. The only line of Vigie in this app. */
export async function handle({ auth }: Http, next: () => Promise<void>) {
  const { id, plan, seats } = auth.user.company;
  customer.set({ customerId: id, plan, seats });
  await next();
}
export class ExportRows { constructor(readonly payload: { report: string; rows: number }) {} async execute() {} }
export class Upgraded { constructor(readonly payload: { companyId: string; from: "free" | "team"; monthly: number }) {} async execute() {} }
