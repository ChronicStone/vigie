import { defineIdentity } from "@vigiejs/sdk/v1";
import { colleagues, customers, drawn } from "./customers.ts";

const DAY = 86_400_000;
const PLANS = ["Personal", "Professional", "Business"] as const;

/** Who the ids are, and what each is to the shop. A real app reads its own tables here. */
export const people = defineIdentity({
  name: "Customers of the shop",
  people: async () => [...customers, ...colleagues].map(({ person, personName, account, accountName }) => ({ id: person, name: personName, role: "CLIENT", email: `${personName.normalize("NFD").replace(/[^A-Za-z ]/g, "").toLowerCase().replaceAll(" ", ".")}@${account.slice(4)}.example`, accountId: account, accountName })),
  accounts: async () => customers.map(({ account, accountName, personName }) => {
    const own = accountName === personName;
    const since = Date.parse("2020-02-01") + drawn("since", account) * 2050 * DAY;
    const age = Math.min(24, Math.max(1, Math.round((Date.now() - since) / (30 * DAY))));
    const months = Array.from({ length: 24 }, (_, i) => (24 - i > age ? 0 : Math.round(drawn("month", account, i) ** 1.4 * (own ? 90 : 720) * 100) / 100));
    const value = months.reduce((sum, month) => sum + month, 0);
    return { id: account, name: accountName, email: `${own ? "me" : "orders"}@${account.slice(4)}.example`, plan: PLANS[own ? 0 : 1 + Math.floor(drawn("plan", account) ** 2 * 2)], since: new Date(since).toISOString().slice(0, 10), worth: { label: "Spent", value, currency: "EUR", note: `${Math.max(1, Math.round(value / 61))} orders`, months } };
  }),
});
