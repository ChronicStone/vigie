import { defineCatalog } from "@vigiejs/sdk/v1";

/** What only the app knows of its jobs: their queue, their switch, their clock and the retry ladder. The rest is in demo/shop/vigie. */
export default defineCatalog({
  lateAfterSeconds: 300,
  retryLadder: ["1 min", "5 min", "30 min", "2 h"],
  providers: {},
  tasks: {
    "parcelo.ship": { integration: "parcelo", switch: "parcelo.ship", serial: "shipment", concurrency: 1, handler: "parcelo/handlers/ship.handler.ts" },
    "parcelo.tracking.read": { integration: "parcelo", switch: "parcelo.read", every: "5m", clock: "Every 5 min", concurrency: 1, handler: "parcelo/handlers/tracking-read.handler.ts" },
    "paynest.payment.ingest": { integration: "paynest", switch: "paynest.read", concurrency: 4, handler: "paynest/handlers/payment-ingest.handler.ts" },
    "paynest.scan": { integration: "paynest", switch: "paynest.read", every: "5m", clock: "Every 5 min", concurrency: 1, handler: "paynest/handlers/scan.handler.ts" },
    "paynest.customer.create": { integration: "paynest", switch: "paynest.customers", concurrency: 2, handler: "paynest/handlers/customer-create.handler.ts" },
    "receipts.render": { integration: "platform", concurrency: 2, handler: "orders/handlers/receipt-render.handler.ts" },
    "receipts.email": { integration: "platform", switch: "receipts.email", concurrency: 4, handler: "orders/handlers/receipt-email.handler.ts" },
    "tax.declare": { integration: "taxbox", switch: "tax.declare", concurrency: 2, handler: "tax/handlers/declare.handler.ts" },
    "tallio.customer.sync": { integration: "tallio", switch: "tallio.customers", concurrency: 1, handler: "tallio/handlers/customer-sync.handler.ts" },
    "tallio.invoices.sync": { integration: "tallio", switch: "tallio.invoices", concurrency: 1, handler: "tallio/handlers/invoices-sync.handler.ts" },
    "pipedeck.company.sync": { integration: "pipedeck", switch: "pipedeck.companies", concurrency: 2, handler: "pipedeck/handlers/company-sync.handler.ts" },
    "emails.delivery-check": { integration: "platform", every: "15m", clock: "Every 15 min", concurrency: 1, handler: "emails/handlers/delivery-check.handler.ts" },
    "carts.sweep": { integration: "platform", every: "15m", clock: "Every 15 min", concurrency: 1, handler: "carts/handlers/sweep.handler.ts" },
    "webhooks.collect": { integration: "platform", switch: "webhooks.send", every: "5m", clock: "Every 5 min", concurrency: 1, handler: "webhooks/handlers/collect.handler.ts" },
    "exports.process": { integration: "platform", concurrency: 1, handler: "exports/handlers/process.handler.ts" },
    "billing.invoices.overdue": { integration: "platform", at: "03:00", clock: "Daily at 03:00", concurrency: 1, handler: "billing/handlers/overdue.handler.ts" },
    "accounts.company-register.refresh": { integration: "platform", switch: "company.register", at: "03:30", clock: "Daily at 03:30", concurrency: 1, handler: "accounts/handlers/register-refresh.handler.ts" },
    "tasks.maintenance": { integration: "platform", at: "04:00", clock: "Daily at 04:00", concurrency: 1, handler: "tasks/handlers/maintenance.handler.ts" },
    "tasks.reconcile": { integration: "platform", at: "04:30", clock: "Daily at 04:30", concurrency: 1, handler: "tasks/handlers/reconcile.handler.ts" },
  },
});
