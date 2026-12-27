import { vigie, click, count, money, page, text } from "@vigiejs/sdk";
import { ExportRows, Upgraded } from "./app.ts";
import { customer } from "./events.ts";

/** Which customer uses it: the job has it from the request that asked for it. */
export const exported = vigie.job(ExportRows, { label: "Exports", group: "Features", good: "up", fields: { ...customer.fields, rows: count() } });
export const shared = vigie.route("shares.create", { label: "Reports shared", group: "Features", good: "up", fields: customer.fields });
export const invited = vigie.route("members.invite", { label: "Invitations", group: "Features", good: "up", fields: { ...customer.fields, role: text() } });
export const upgraded = vigie.job(Upgraded, { label: "Upgrades", good: "up", fields: { monthly: money("EUR"), from: text() } });

vigie.flow("first-export", { label: "First export", follow: "user", within: "7d", steps: { opens: page("/reports"), asks: click("Export", { page: "/reports" }), gets: ExportRows } });
vigie.alert("fewer-customers-export", { on: exported, unique: "customerId", where: { plan: ["team", "company"] }, below: "20%", than: "last week", over: "7d" });
