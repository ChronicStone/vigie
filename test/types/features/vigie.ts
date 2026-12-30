import { call, defineAlert, defineEntity, defineFlow, defineJob, defineRoute, click, count, job, metric, money, page, route, text } from "@vigiejs/sdk";
import { ExportRows, Upgraded } from "./app.ts";
import { customer } from "./events.ts";

/** Which customer uses it: the job has it from the request that asked for it. */
export const exported = defineJob(ExportRows, { label: "Exports", group: "Features", good: "up", fields: { ...customer.fields, rows: count() } });
export const shared = defineRoute("shares.create", { label: "Reports shared", group: "Features", good: "up", fields: customer.fields });
export const invited = defineRoute("members.invite", { label: "Invitations", group: "Features", good: "up", fields: { ...customer.fields, role: text() } });
export const upgraded = defineJob(Upgraded, { label: "Upgrades", good: "up", fields: { monthly: money("EUR"), from: text() } });

defineJob("invoices.month", { at: "08:00", timezone: "Europe/Lisbon", monthDay: 5 });
defineEntity("report", { ids: ["reportId", { in: "subject.id", when: { "subject.type": "report" } }, { in: "task.key", as: "report:*" }] });
defineAlert("mail-refused", { on: "calls", where: { operation: "messages.send", method: "POST", outcome: "failed" }, above: 5, over: "10m" });
defineAlert("labels-fail", { on: call("api.parcelo.example"), where: { operation: "labels.create", status: 503 }, above: 3 });
defineAlert("printer-off", { on: ExportRows, where: { code: "PRINTER_OFF" }, above: 10, over: "1h" });
defineAlert("exports-wait", { on: ExportRows, waiting: "oldest", above: "15m", for: "2m" });
defineAlert("jobs-pile-up", { on: "jobs", waiting: "count", by: "job", above: 500, label: "Jobs pile up" });
defineAlert("invoices-wait", { on: job("invoices.month"), waiting: "count", above: "usual" });
defineAlert("heap", { on: metric("process.memory.usage"), max: "value", above: "410MiB", for: "10m", by: "service" });
defineAlert("pool-full", { on: metric("db.pool.used"), where: { "@pool": "main" }, max: "value", dividedBy: { on: metric("db.pool.size"), max: "value" }, above: "80%" });
defineAlert("loop-slow", { on: metric("nodejs.eventloop.delay.p99"), max: "value", above: "200ms", by: "@host" });
defineAlert("nobody-exports", { on: exported, below: 1, over: "1h", quiet: { from: "22:00", to: "07:00", timezone: "Europe/Lisbon" } });
const firstExport = defineFlow("first-export", { label: "First export", follow: "user", within: "7d", steps: { opens: page("/reports"), asks: click("Export", { page: "/reports" }), gets: ExportRows } });
defineAlert("fewer-customers-export", { on: exported, unique: "customerId", where: { plan: ["team", "company"] }, below: "20%", than: "last week", over: "7d" });
defineAlert("exports-stuck", { on: firstExport, where: { state: "stuck" }, above: 0, by: "step" });
defineAlert("exports-get-stuck", { on: firstExport, where: { transition: "stuck" }, over: "10m", above: 0 });
/** Any of the two begins it, and a customer who leaves ends it wherever it stands. */
defineFlow("month", {
  steps: { asked: { on: [shared, invited], id: ({ customerId }) => customerId }, invoiced: { on: job("invoices.month"), id: ({ payload }) => payload.customerId, within: "2d" }, paid: ExportRows },
  ends: [{ on: route("orders.show"), as: "Closed", id: ({ user }) => user }, { on: exported, as: "Refused", where: { outcome: "failed", rows: { above: 10 } } }],
});
