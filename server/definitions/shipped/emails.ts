import { dashboard, field, logs, panel, signal } from "../../builder/index.ts";
import { type Kit, written } from "./written.ts";

/** An event that sent something says how many with `emails.sent` and `emails.failed`. */
const emails = signal("vigie.emails", {
  from: logs,
  fields: { sent: field.number("emails.sent"), refused: field.number("emails.failed"), template: field.text("emails.template"), took: field.duration("emails.durationMs"), why: field.text("emails.error") },
});
const refused = emails.where({ refused: { above: 0 } });
/** What the provider says later: they arrived, came back, or were marked as spam. */
const checks = signal("vigie.emails.checked", {
  from: logs,
  fields: { checked: field.number("emailDeliveries.checked"), arrived: field.number("emailDeliveries.delivered"), back: field.number("emailDeliveries.bounced"), spam: field.number("emailDeliveries.complained") },
});

const sending = [
  panel(emails.sum("sent").over(), { title: "Sent", as: "bars" }),
  [panel(emails.where({ sent: { above: 0 } }).sum("sent").by("template").top(12), { title: "Sent, by template", as: "bars" }), panel(refused.sum("refused").by("why").top(12), { title: "Refused, by reason", as: "bars" })],
  panel(refused.rows("template", "why", "service").limit(30), { title: "Refused" }),
] as const;
const figures = [panel(emails.sum("sent"), { title: "Sent" }), panel(emails.sum("refused"), { title: "Refused" }), panel(emails.p95("took"), { title: "Time to send, slowest 5%" })] as const;
const sent = "SELECT 1 FROM logs WHERE Timestamp > now() - INTERVAL 7 DAY AND LogAttributes['emails.sent'] != '' LIMIT 1";

export const mails: Kit = [
  { shown: written(dashboard("emails", [[...figures, panel(checks.sum("arrived"), { title: "Arrived" }), panel(checks.sum("back"), { title: "Came back" }), panel(checks.sum("spam"), { title: "Marked as spam" })], ...sending], { title: "E-mails" })), found: "SELECT 1 FROM logs WHERE Timestamp > now() - INTERVAL 7 DAY AND LogAttributes['emailDeliveries.checked'] != '' LIMIT 1" },
  { shown: written(dashboard("emails", [[...figures], ...sending], { title: "E-mails" })), found: sent },
];
