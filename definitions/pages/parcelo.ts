import { definePage, eventList, funnel, row, series, stateLine, table, ui } from "@vigiejs/sdk/v1";

const deliver = `FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env AND TaskKind = 'parcelo.ship'`;

export default definePage({
  id: "parcelo",
  title: "Parcelo",
  nav: { group: "Processes", order: 10 },
  process: "order-fulfilment",
  layout: [
    stateLine({
      sql: `SELECT countIf(Outcome = 'failed') AS failed, count() AS total ${deliver}`,
      text: (r) => (r.failed ? ui.inline(ui.text(`${r.failed} delivery attempts failed`, { tone: "warn" }), ui.text(" of ", { tone: "muted" }), ui.text(String(r.total), { tone: "muted" }), ui.text(". Most recover on the next retry.", { tone: "muted" })) : ui.text(Number(r.total) ? "Every delivery went through." : "Nothing was sent in this period.")),
    }),
    funnel({
      title: "Parcels, from Parcelo to delivered",
      source: "defineProcess",
      steps: [
        { label: "Followed", sql: `SELECT sum(toUInt32OrZero(LogAttributes['parcelo.parcelsTracked'])) AS n FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env`, note: "in what Parcelo sends back" },
        { label: "Unmatched", sql: `SELECT sum(toUInt32OrZero(LogAttributes['parcelo.parcelsUnmatched'])) AS n FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env`, note: "no order has this number", bad: true },
        { label: "Sent", sql: `SELECT uniqExact(TaskId) AS n ${deliver}`, note: "by us, each once" },
        { label: "Taken", sql: `SELECT uniqExactIf(TaskId, Outcome = 'succeeded') AS n ${deliver}`, note: "accepted by Parcelo" },
        { label: "Delivered", sql: `SELECT sum(toUInt32OrZero(LogAttributes['parcelo.parcelsDelivered'])) AS n FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env`, note: "signed for" },
      ],
    }),
    row(
      table({ title: "Why deliveries fail", span: 6, sql: `SELECT coalesce(nullIf(LogAttributes['why'], ''), LogAttributes['taskOutcome.reason']) AS why, count() AS attempts ${deliver} AND Outcome = 'failed' GROUP BY why ORDER BY attempts DESC LIMIT 10` }),
      series({ title: "Deliveries over time", span: 6, kind: "bars", sql: `SELECT $__bucket(Timestamp) AS t, countIf(Outcome = 'succeeded') AS ok, countIf(Outcome = 'failed') AS error ${deliver} GROUP BY t ORDER BY t` }),
    ),
    eventList({ title: "Refused and rate limited", where: { "taskOutcome.type": "RETRY", "task.integration": "parcelo" }, limit: 12 }),
  ],
});
