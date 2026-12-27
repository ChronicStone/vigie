import { defineCatalog } from "@vigiejs/sdk/v1";

export default defineCatalog({
  providers: {
    "api.parcelo.example": "Parcelo",
    "api.paynest.example": "Paynest",
    "api.tallio.example": "Tallio",
    "api.postwing.example": "Postwing",
    "api.pipedeck.example": "Pipedeck",
    "api.taxbox.example": "Taxbox",
    "api.registry.example": "Company register",
    "api.parcelo.example:443": "Parcelo",
  },
  tasks: {},
  slos: [
    {
      id: "api-available",
      name: "API available",
      objective: 99.9,
      good: "SELECT sumIf(Requests, StatusClass < 500) AS v FROM req_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env",
      total: "SELECT sum(Requests) AS v FROM req_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env",
    },
    {
      id: "parcelo-delivery",
      name: "Labels print the first time",
      objective: 85,
      good: "SELECT sumIf(Attempts, Outcome = 'succeeded') AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind = 'parcelo.ship'",
      total: "SELECT sum(Attempts) AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind = 'parcelo.ship'",
    },
    {
      id: "payments-ingested",
      name: "Payments are stored",
      objective: 99.5,
      good: "SELECT sumIf(Attempts, Outcome = 'succeeded') AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind = 'paynest.payment.ingest'",
      total: "SELECT sum(Attempts) AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind = 'paynest.payment.ingest'",
    },
    {
      id: "billing-sync",
      name: "Invoices reach accounting",
      objective: 90,
      good: "SELECT sumIf(Attempts, Outcome = 'succeeded') AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind LIKE 'tallio.%'",
      total: "SELECT sum(Attempts) AS v FROM task_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env AND TaskKind LIKE 'tallio.%'",
    },
  ],
  rules: [
    { id: "customers-account", name: "GET /v1/customers reads the accounts at most 12 times", entry: { method: "GET", route: "/v1/customers" }, statement: 'FROM "account"', atMost: 12 },
    { id: "deliver-once", name: "parcelo.ship calls Parcelo exactly once", entry: { taskKind: "parcelo.ship" }, host: "api.parcelo.example", exactly: 1 },
    { id: "register-queries", name: "POST /v1/orders/:id/checkout runs at most 20 queries", entry: { method: "POST", route: "/v1/orders/:id/checkout" }, atMost: 20 },
    { id: "ses-calls", name: "emails.delivery-check calls Postwing at most 200 times", entry: { taskKind: "emails.delivery-check" }, host: "api.postwing.example", atMost: 200 },
  ],
});
