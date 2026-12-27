import { definePage, eventList, funnel, row, series, stateLine, table, ui } from "@vigiejs/sdk/v1";

const sync = `FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env AND TaskKind LIKE 'tallio.%'`;

export default definePage({
  id: "tallio",
  title: "Tallio",
  nav: { group: "Processes", order: 30 },
  process: "billing-sync",
  layout: [
    stateLine({
      sql: `SELECT countIf(Outcome = 'failed') AS failed, count() AS total ${sync}`,
      text: (r) => (r.failed / Math.max(r.total, 1) > 0.05 ? ui.inline(ui.text("Tallio sync is failing", { tone: "error" }), ui.text(` on ${r.failed} of ${r.total} attempts.`, { tone: "muted" })) : ui.text("Tallio sync is healthy.")),
    }),
    funnel({
      title: "Tallio sync, from start to finish",
      source: "defineProcess",
      steps: [
        { label: "Clients sent", sql: `SELECT uniqExactIf(TaskId, TaskKind = 'tallio.customer.sync') AS n ${sync}` },
        { label: "Clients refused", sql: `SELECT uniqExactIf(TaskId, TaskKind = 'tallio.customer.sync' AND Outcome = 'failed') AS n ${sync}`, bad: true },
        { label: "Invoices sent", sql: `SELECT uniqExactIf(TaskId, TaskKind = 'tallio.invoices.sync' AND Outcome = 'succeeded') AS n ${sync}` },
      ],
    }),
    row(
      table({ title: "Why it fails", span: 6, sql: `SELECT coalesce(nullIf(LogAttributes['why'], ''), LogAttributes['taskOutcome.reason']) AS why, count() AS attempts ${sync} AND Outcome = 'failed' GROUP BY why ORDER BY attempts DESC LIMIT 10` }),
      series({ title: "Attempts over time", span: 6, kind: "bars", sql: `SELECT $__bucket(Timestamp) AS t, countIf(Outcome = 'succeeded') AS ok, countIf(Outcome = 'failed') AS error ${sync} GROUP BY t ORDER BY t` }),
    ),
    eventList({ title: "Failed attempts", where: { "task.integration": "tallio", outcome: "failed" }, limit: 12 }),
  ],
});
