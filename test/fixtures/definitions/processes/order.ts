import { defineProcess, step } from "@vigiejs/sdk/v1";

export const fulfilment = defineProcess({
  id: "order-fulfilment",
  title: "Order",
  subject: "order",
  keyPrefix: "order:",
  description: "From a Paynest payment to a parcel on its way.",
  sla: "4h",
  steps: [
    step.task("paynest.payment.ingest", { label: "Paid", expectWithin: "30m" }),
    step.parallel([
      step.task("receipts.render", { label: "Receipt", expectWithin: "10m", optional: true }),
      step.task("receipts.email", { label: "E-mail", expectWithin: "1h", optional: true }),
      step.task("parcelo.ship", { label: "Label", expectWithin: "15m", optional: true, provider: "parcelo" }),
      step.task("tax.declare", { label: "Tax", expectWithin: "24h", optional: true }),
    ]),
  ],
});

export const customers = defineProcess({
  id: "customer-registration",
  title: "Customer",
  subject: "customer",
  keyPrefix: "customer:",
  steps: [step.task("paynest.customer.create", { label: "Paynest account", expectWithin: "1h" })],
});

export const billing = defineProcess({
  id: "billing-sync",
  title: "Invoice",
  subject: "invoice",
  keyPrefix: "invoice:",
  steps: [
    step.task("tallio.customer.sync", { label: "Client in Tallio", expectWithin: "1h" }),
    step.task("tallio.invoices.sync", { label: "Invoice in Tallio", expectWithin: "1h" }),
  ],
});

export const exportsProcess = defineProcess({
  id: "exports",
  title: "Export",
  subject: "export",
  keyPrefix: "export:",
  steps: [step.task("exports.process", { label: "File made", expectWithin: "30m" })],
});

export const crm = defineProcess({
  id: "crm-sync",
  title: "Company",
  subject: "company",
  keyPrefix: "company:",
  steps: [step.task("pipedeck.company.sync", { label: "Sent to Pipedeck", expectWithin: "1h" })],
});
