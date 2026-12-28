import { address, vigie } from "@vigiejs/sdk";
import { checkout, parcels, payments, receipting, receipts } from "./shop.ts";

// ── What must not happen ─────────────────────────────────────────────────────────────────────────────────────────────

vigie.alert("without-receipt", { label: "Paid without a receipt", on: receipting, where: { state: "stuck" }, above: 10, over: "1h" });
vigie.alert("receipts-refused", { label: "Receipts are refused", on: receipts, share: { outcome: "failed" }, above: "25%", over: "15m", atLeast: 20, notify: "#shop-ops" });
/** One alert for all customers. It lists those who are past the limit. */
vigie.alert("customers-without-mail", { label: "Mail does not arrive", on: receipts, share: { outcome: "failed" }, by: "workspace.accountId", above: "50%", over: "1h", atLeast: 5 });
vigie.alert("checkout-fails", { label: "Checkout fails", on: checkout, share: { status: { above: 499 } }, above: "5%", over: "10m", atLeast: 2, notify: ["#shop-ops", "On call"] });
vigie.alert("payments-fail", { label: "Payments fail", on: payments, share: { outcome: "failed" }, above: "5%", over: "15m", atLeast: 3, notify: "On call" });
vigie.alert("no-payments", { label: "No order is paid", on: payments, below: 1, over: "30m" });

// ── Addresses, asked every minute ────────────────────────────────────────────────────────────────────────────────────

// Our own only. A check every minute would spend what a provider allows us.
vigie.alert("api", { label: "API does not answer", on: address("https://api.comptoir-lune.example/ready", { status: 200 }) });
vigie.alert("app", { label: "App does not answer", on: address("https://app.comptoir-lune.example") });
vigie.alert("shop", { label: "Shop does not answer", on: address("https://shop.comptoir-lune.example", { status: 200, body: "Add to cart", within: "5s", certificate: 14 }) });

// ── What we promise over a month ─────────────────────────────────────────────────────────────────────────────────────

vigie.alert("api-available", { label: "API available", on: "requests", share: { status: { below: 500 } }, keep: 99.9, over: "30d" });
vigie.alert("payments-ingested", { label: "Payments are stored", on: payments, share: { outcome: "succeeded" }, keep: 99.5, over: "30d" });
vigie.alert("parcelo-delivery", { label: "Labels print the first time", on: parcels, share: { outcome: "succeeded" }, keep: 85, over: "30d" });
vigie.alert("billing-sync", { label: "Invoices reach accounting", on: "jobs", where: { job: { startsWith: "tallio." } }, share: { outcome: "succeeded" }, keep: 90, over: "30d" });

// ── Limits inside each request and each run ──────────────────────────────────────────────────────────────────────────

vigie.alert("register-queries", { label: "Checkout asks too much", on: "queries", where: { route: "/v1/orders/:id/checkout" }, per: "request", above: 20, over: "1h" });
vigie.alert("customers-account", { label: "Customer list is heavy", on: "queries", where: { route: "/v1/customers", text: { contains: 'FROM "account"' } }, per: "request", above: 12, over: "1h" });
vigie.alert("deliver-once", { label: "Parcels are sent twice", on: "calls", where: { job: "parcelo.ship", host: "api.parcelo.example" }, per: "job", above: 1, over: "1h" });
vigie.alert("ses-calls", { label: "Postwing is asked a lot", on: "calls", where: { job: "emails.delivery-check", host: "api.postwing.example" }, per: "job", above: 200, over: "1h" });
