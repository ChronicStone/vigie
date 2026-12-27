/** What each route of the demo shop does, step by step: the calls a trace shows, and the line each one comes from. */
export type Work = {
  does: "code" | "sql" | "redis" | "call";
  /** Of a function: "PriceList.total". Of a statement: its text. Of a call: "POST api.paynest.example". */
  name: string;
  /** "app/modules/cart/price_list.ts:58" */
  at?: string;
  /** Its own time, without what is inside it. */
  ms: number;
  /** One after the other, from the least to the most. */
  times?: readonly [least: number, most: number];
  rows?: number;
  path?: string;
  operation?: string;
  inside?: Work[];
};
export type Route = { method: string; pattern: string; name: string; weight: number; /** The newest release calls it no more. */ dropped?: true; work: (latest: boolean) => Work[] };

const app = (path: string) => `app/modules/${path}`;
const code = (name: string, at: string, ms: number, inside: Work[] = []): Work => ({ does: "code", name, at: app(at), ms, inside });
const sql = (name: string, at: string, ms: number, more: Partial<Work> = {}): Work => ({ does: "sql", name, at: app(at), ms, rows: 1, ...more });
const redis = (name: string, at: string, ms = 1.4): Work => ({ does: "redis", name, at: app(at), ms });
const call = (name: string, at: string, ms: number, path: string, operation: string): Work => ({ does: "call", name, at: app(at), ms, path, operation });

const session = redis("GET session:*", "auth/session_guard.ts:31");
const CART = `SELECT * FROM "cart_line" WHERE "session_id" = $1`;
const PRICE = `SELECT "amount" FROM "price" WHERE "product_id" = $1 AND "list_id" = $2 ORDER BY "valid_from" DESC LIMIT 1`;
const PRICES = `SELECT "product_id", "amount" FROM "price" WHERE "product_id" = ANY($1) AND "list_id" = $2`;
/** The newest release asks for the price of each line instead of all of them at once. */
const total = (latest: boolean) =>
  code("PriceList.total", "cart/price_list.ts:58", 2, [latest ? sql(PRICE, "cart/price_list.ts:61", 2.2, { times: [28, 58] }) : sql(PRICES, "cart/price_list.ts:59", 6, { rows: 44 })]);

export const WORK: readonly Route[] = [
  { method: "GET", pattern: "/v1/products/:id", name: "v1.products.show", weight: 11, work: () => [session, code("ProductsController.show", "catalogue/products_controller.ts:24", 24, [redis("GET product:*", "catalogue/product_cache.ts:12", 3), sql(`SELECT * FROM "product" WHERE "id" = $1 LIMIT 1`, "catalogue/product_service.ts:33", 22), sql(`SELECT * FROM "variant" WHERE "product_id" = $1`, "catalogue/product_service.ts:38", 11, { rows: 6 })])] },
  { method: "GET", pattern: "/v1/session", name: "v1.session.show", weight: 9, work: () => [session, code("SessionController.show", "auth/session_controller.ts:14", 5, [sql(`SELECT * FROM "session" WHERE "token" = $1 LIMIT 1`, "auth/session_service.ts:19", 6)])] },
  { method: "GET", pattern: "/v1/search", name: "v1.search.index", weight: 6, work: () => [session, code("SearchController.index", "search/search_controller.ts:18", 7, [sql(`SELECT "id", "name", "rank" FROM "product_index" WHERE "document" @@ websearch_to_tsquery($1) ORDER BY "rank" DESC LIMIT 48`, "search/search_service.ts:47", 170, { rows: 48 }), code("Ranking.byStock", "search/ranking.ts:22", 28)])] },
  { method: "GET", pattern: "/v1/cart", name: "v1.cart.show", weight: 11, work: (latest) => [session, code("CartController.show", "cart/cart_controller.ts:21", 9, [sql(CART, "cart/cart_service.ts:40", 8, { rows: 44 }), total(latest)])] },
  { method: "GET", pattern: "/v1/customers", name: "v1.customers.index", weight: 3, work: () => [session, code("CustomersController.index", "customers/customers_controller.ts:29", 12, [sql(`SELECT "id", "name", "created_at" FROM "customer" WHERE "account_id" = $1 ORDER BY "created_at" DESC LIMIT $2`, "customers/customer_service.ts:52", 18, { rows: 25 }), sql(`SELECT * FROM "account" WHERE "id" = $1 LIMIT 1`, "customers/customer_presenter.ts:17", 2, { times: [6, 12] })])] },
  { method: "GET", pattern: "/v1/customers/:id", name: "v1.customers.show", weight: 3, work: () => [session, code("CustomersController.show", "customers/customers_controller.ts:47", 9, [sql(`SELECT * FROM "customer" WHERE "id" = $1 LIMIT 1`, "customers/customer_service.ts:71", 7), sql(`SELECT "id", "total", "created_at" FROM "order" WHERE "customer_id" = $1 ORDER BY "created_at" DESC LIMIT $2`, "customers/customer_service.ts:76", 14, { rows: 12 })])] },
  { method: "GET", pattern: "/v1/orders/:id", name: "v1.orders.show", weight: 3.4, work: () => [session, code("OrdersController.show", "orders/orders_controller.ts:33", 22, [sql(`SELECT * FROM "order" WHERE "id" = $1 LIMIT 1`, "orders/order_service.ts:28", 6), sql(`SELECT * FROM "order_line" WHERE "order_id" = $1`, "orders/order_service.ts:31", 24, { rows: 14 })])] },
  { method: "POST", pattern: "/v1/orders", name: "v1.orders.store", weight: 1.6, work: () => [session, code("OrdersController.store", "orders/orders_controller.ts:58", 14, [code("Stock.reserve", "stock/stock_service.ts:66", 3, [sql(`SELECT "sku", "quantity" FROM "stock" WHERE "sku" = ANY($1) FOR UPDATE`, "stock/stock_service.ts:70", 96, { rows: 14 })]), sql(`INSERT INTO "order" ("customer_id", "total", "currency") VALUES ($1, $2, $3) RETURNING "id"`, "orders/order_service.ts:88", 9), sql(`INSERT INTO "order_line" ("order_id", "sku", "quantity", "amount") SELECT * FROM UNNEST($1::text[], $2::text[], $3::int[], $4::int[])`, "orders/order_service.ts:94", 31, { rows: 14 }), code("OrderEvents.publish", "orders/order_events.ts:15", 21)])] },
  { method: "POST", pattern: "/v1/orders/:id/checkout", name: "v1.orders.checkout", weight: 2.4, work: (latest) => [session, code("CheckoutController.store", "checkout/checkout_controller.ts:37", 6, [sql(CART, "cart/cart_service.ts:40", 8, { rows: 44 }), total(latest), ...(latest ? [call("POST api.taxbox.example", "checkout/tax_quote.ts:22", 21, "/v1/quotes", "createQuote")] : []), code("Payment.charge", "checkout/payment.ts:46", 4, [call("POST api.paynest.example", "checkout/payment.ts:46", 262, "/v1/charges", "createCharge")]), sql(`UPDATE "order" SET "paid_at" = $1, "payment_id" = $2 WHERE "id" = $3`, "checkout/checkout_service.ts:63", 9)])] },
  { method: "POST", pattern: "/v1/payments/webhook", name: "v1.payments.webhook", weight: 0, work: () => [code("WebhookController.store", "payments/webhook_controller.ts:19", 5, [sql(`SELECT * FROM "order" WHERE "payment_id" = $1 LIMIT 1`, "payments/webhook_service.ts:27", 12), call("GET api.paynest.example", "payments/webhook_service.ts:31", 148, "/v1/charges/ch_91d3a7", "getCharge"), sql(`UPDATE "order" SET "status" = $1 WHERE "id" = $2`, "payments/webhook_service.ts:36", 16)])] },
  { method: "GET", pattern: "/v1/dashboard/overview", name: "v1.dashboard.overview", weight: 1.6, work: () => [session, code("DashboardController.overview", "dashboard/dashboard_controller.ts:16", 18, [sql(`SELECT COUNT(*), SUM("total") FROM "order" WHERE "account_id" = $1 AND "created_at" > $2`, "dashboard/dashboard_service.ts:24", 74), sql(`SELECT DATE_TRUNC('day', "created_at") AS "day", SUM("total") FROM "order" WHERE "account_id" = $1 GROUP BY 1`, "dashboard/dashboard_service.ts:35", 88, { rows: 30 })])] },
  { method: "GET", pattern: "/v1/notifications", name: "v1.notifications.index", weight: 5, work: () => [session, code("NotificationsController.index", "notifications/notifications_controller.ts:12", 6, [sql(`SELECT * FROM "notification" WHERE "user_id" = $1 AND "read_at" IS NULL ORDER BY "created_at" DESC LIMIT $2`, "notifications/notification_service.ts:20", 11, { rows: 8 })])] },
  { method: "GET", pattern: "/v1/orders/:id/receipt", name: "v1.receipts.show", weight: 1.2, work: () => [session, code("ReceiptsController.show", "orders/receipts_controller.ts:20", 6, [sql(`SELECT * FROM "receipt" WHERE "order_id" = $1 LIMIT 1`, "orders/receipt_service.ts:18", 7), code("ReceiptPdf.render", "orders/receipt_pdf.ts:41", 82)])] },
  { method: "GET", pattern: "/v1/accounts/:id", name: "v1.accounts.show", weight: 1.6, work: () => [session, code("AccountsController.show", "accounts/accounts_controller.ts:22", 8, [sql(`SELECT * FROM "account" WHERE "id" = $1 LIMIT 1`, "accounts/account_service.ts:19", 7), sql(`SELECT * FROM "contract" WHERE "account_id" = $1`, "accounts/account_service.ts:24", 21, { rows: 3 })])] },
  { method: "PATCH", pattern: "/v1/contracts/:id", name: "v1.contracts.update", weight: 0.4, work: () => [session, code("ContractsController.update", "accounts/contracts_controller.ts:44", 16, [sql(`UPDATE "contract" SET "terms" = $1, "updated_at" = $2 WHERE "id" = $3`, "accounts/contract_service.ts:58", 42)])] },
  { method: "POST", pattern: "/v1/exports", name: "v1.exports.store", weight: 0.3, work: () => [session, code("ExportsController.store", "exports/exports_controller.ts:17", 44, [sql(`INSERT INTO "export" ("account_id", "filter") VALUES ($1, $2) RETURNING "id"`, "exports/export_service.ts:26", 12)])] },
  // The shop worked out its own tax, until Taxbox did.
  { method: "GET", pattern: "/v1/taxes", name: "v1.taxes.show", weight: 2.2, dropped: true, work: () => [session, code("TaxesController.show", "checkout/taxes_controller.ts:14", 5, [redis("GET tax:*", "checkout/tax_rates.ts:9")])] },
  { method: "GET", pattern: "/v1/tasks", name: "v1.tasks.index", weight: 1, work: () => [session, code("TasksController.index", "tasks/tasks_controller.ts:15", 7, [sql(`SELECT "id", "kind", "state" FROM "task" WHERE "account_id" = $1 ORDER BY "created_at" DESC LIMIT $2`, "tasks/task_service.ts:33", 19, { rows: 50 })])] },
];

/** The statements of a job, the same ones each time it runs. */
export const JOB_WORK: Record<string, Work[]> = {
  "parcelo.ship": [sql(`SELECT * FROM "shipment" WHERE "id" = $1 LIMIT 1`, "parcelo/handlers/ship.handler.ts:27", 4), sql(`SELECT * FROM "address" WHERE "id" = $1 LIMIT 1`, "parcelo/handlers/ship.handler.ts:29", 3), sql(`UPDATE "shipment" SET "tracking_number" = $1, "shipped_at" = $2 WHERE "id" = $3`, "parcelo/handlers/ship.handler.ts:58", 7)],
  "parcelo.tracking.read": [sql(`SELECT "id", "tracking_number" FROM "shipment" WHERE "delivered_at" IS NULL ORDER BY "shipped_at" LIMIT 200`, "parcelo/handlers/tracking-read.handler.ts:21", 1640, { rows: 200 }), sql(`UPDATE "shipment" SET "delivered_at" = $1 WHERE "tracking_number" = $2`, "parcelo/handlers/tracking-read.handler.ts:44", 3, { times: [2, 9] })],
  "receipts.email": [sql(`SELECT * FROM "receipt" WHERE "order_id" = $1 LIMIT 1`, "orders/handlers/receipt-email.handler.ts:18", 4), sql(`SELECT * FROM "customer" WHERE "id" = $1 LIMIT 1`, "orders/handlers/receipt-email.handler.ts:20", 3), sql(`INSERT INTO "mail" ("order_id", "template", "message_id") VALUES ($1, $2, $3)`, "orders/handlers/receipt-email.handler.ts:39", 5)],
  "receipts.render": [sql(`SELECT * FROM "order" WHERE "id" = $1 LIMIT 1`, "orders/handlers/receipt-render.handler.ts:16", 4), sql(`SELECT * FROM "order_line" WHERE "order_id" = $1`, "orders/handlers/receipt-render.handler.ts:17", 8, { rows: 14 }), sql(`INSERT INTO "receipt" ("order_id", "file") VALUES ($1, $2)`, "orders/handlers/receipt-render.handler.ts:35", 6)],
  "paynest.payment.ingest": [sql(`SELECT * FROM "order" WHERE "payment_id" = $1 LIMIT 1`, "paynest/handlers/payment-ingest.handler.ts:24", 5), sql(`UPDATE "order" SET "paid_at" = $1, "payment_id" = $2 WHERE "id" = $3`, "paynest/handlers/payment-ingest.handler.ts:41", 8)],
};
const ANY_JOB = [sql(`SELECT * FROM "task" WHERE "id" = $1 LIMIT 1`, "tasks/task_runner.ts:52", 3), sql(`UPDATE "task" SET "state" = $1, "updated_at" = $2 WHERE "id" = $3`, "tasks/task_runner.ts:88", 5)];
export const jobWork = (kind: string) => [...(JOB_WORK[kind] ?? []), ...ANY_JOB];
