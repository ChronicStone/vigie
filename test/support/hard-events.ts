/** What an app of ten years sends: every kind of code a page can be asked to show, in its longest and its oddest form. Each is sent often enough for a list to hold it. */
const hex = (n: number, seed: string) => new Bun.CryptoHasher("sha256").update(seed).digest("hex").slice(0, n);

const ROUTES: [method: string, route: string, status: number][] = [
  ["GET", "/api/v2/organizations/:organizationId/warehouses/:warehouseId/stock-movements/:movementId/adjustments", 200],
  ["POST", "/api/v2/orders/:id/checkout", 201], ["PUT", "/api/v2/customers/:id/address", 204], ["PATCH", "/v1/price_lists/[listId]", 409],
  ["DELETE", "/v1/sessions/*", 401], ["HEAD", "/exports/{exportId}.csv", 304], ["OPTIONS", "/v1/orders", 204], ["GET", "/", 200],
  ["GET", "/health", 503], ["POST", "/webhooks/paynest", 500], ["GET", "/old-catalogue", 301], ["GET", "/search", 422],
];
const STATEMENTS = [
  `SELECT "o"."id", "o"."total_cents", count(*) FILTER (WHERE "l"."state" = 'shipped') AS "shipped" FROM "orders" "o" LEFT JOIN "order_lines" "l" ON "l"."order_id" = "o"."id" WHERE "o"."customer_id" = $1 AND "o"."created_at" >= $2 GROUP BY "o"."id" ORDER BY "o"."created_at" DESC LIMIT 50`,
  `INSERT INTO "warehouse_stock_movements" ("warehouse_id", "sku", "delta") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING "id"`,
  `UPDATE customer_address SET city = 'Clermont-Ferrand', updated_at = now() WHERE id = $1`,
  `WITH recent AS (SELECT * FROM price_lists WHERE active IS TRUE) SELECT coalesce(max(amount), 0) FROM recent`,
  `DELETE FROM sessions WHERE expires_at < now() - interval '30 days'`, "BEGIN", "CREATE INDEX CONCURRENTLY orders_by_day ON orders (created_at)",
];
const COMMANDS = ["GET session:*", "HGETALL cart:9f31c2aa:lines", "SETEX rate-limit:203.0.113.9 60", "DEL price:fr:sku_88121"];
const CALLS: [method: string, host: string, path: string, status: number, operation?: string][] = [
  ["POST", "api.paynest.example", "/v1/charges/ch_3Pq81Zk2/capture", 402, "captureCharge"], ["GET", "eu-west-3.storage.parcelo.example", "/labels/2026/12/26/label-88121.pdf", 200], ["DELETE", "hooks.tallio.example", "/v3/invoices/{id}/lines", 429, "invoices.deleteLines"],
];
const ERRORS = [
  { name: "TypeError", message: "Cannot read properties of undefined (reading 'total_cents')", stack: "TypeError: Cannot read properties of undefined (reading 'total_cents')\n    at OrderTotals.compute (/app/src/orders/order-totals.ts:88:21)\n    at async CheckoutController.store (/app/src/http/controllers/checkout_controller.ts:142:9)\n    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)\n    at async /app/node_modules/@adonisjs/http-server/build/chunk-OBPUKK7W.js:1482:7" },
  { name: "PaymentDeclinedException", message: "CARD_DECLINED: 'insufficient_funds' from api.paynest.example after 3 tries", stack: "PaymentDeclinedException: CARD_DECLINED\n    at PaynestClient.captureCharge (/app/src/payments/paynest.client.ts:51:13)" },
  { name: "Error", message: 'duplicate key value violates unique constraint "orders_reference_key"', stack: "Error: duplicate key value\n    at insertOrder (/app/src/orders/repository.ts:12:3)" },
  { name: "FetchError", message: "request to https://hooks.tallio.example/v3/invoices failed, reason: connect ECONNREFUSED 203.0.113.44:443", stack: "FetchError: request failed\n    at sync (/app/jobs/tallio_sync.ts:9:1)" },
];
const LINES: [level: string, message: string][] = [
  ["debug", "cache miss session:9f31c2aa, asked orders_by_day in 12.4 ms"], ["info", "GET /api/v2/orders/4411 200 in 38 ms"], ["info", 'sent {"orderId":"order_7862","total":129.5,"paid":true,"coupon":null} to api.paynest.example'],
  ["warn", "x-ratelimit-remaining: 0 from api.paynest.example, trying again in 30 s"], ["warn", "PAYNEST_SECRET_KEY=*** is read from .env.production, which is deprecated since v7.2.0"], ["error", "TypeError: Cannot read properties of undefined (reading 'total_cents') at src/orders/order-totals.ts:88"],
  ["info", "schedule nightly.price-lists runs at 15 2 * * 1-5"], ["info", "npx vigie deploy --release 2026.12.26-9f31c2a --env production"], ["fatal", "out of memory in worker billing-7c9d8f6b5-x2k4p, 512 MB of 512 MB"], ["info", 'SELECT "id" FROM "orders" WHERE "id" = $1 took 418 ms'],
  ["trace", "customer.plan=enterprise order.total_cents=12950 http.status_code=201 user_agent=Mozilla/5.0"], ["info", "content-type: application/json; charset=utf-8, content-length 1482"],
];
const JOBS = ["invoices.monthly.reconcileWithTallio", "nightly.price-lists", "courier.ship", "mail.order_confirmation"];
const RELEASES = ["2026.12.24-1ed5c2dc", "2026.12.26-9f31c2aa41b7", "v7.2.0-rc.1+build.4417"];

/** `base`: the last moment. Every field is what an SDK writes. */
export function hardEvents(environment: string, now = Date.now()): object[] {
  const all: object[] = [];
  const times = 30;
  for (let i = 0; i < times; i++) {
    const at = now - 60_000 - i * 9 * 60_000;
    const release = RELEASES[Math.floor((1 - i / times) * (RELEASES.length - 0.01))]!;
    const about = { service: i % 4 ? "shop-api" : "warehouse-stock-synchronisation-worker", environment, release };
    for (const [n, [method, route, status]] of ROUTES.entries()) {
      const [trace, root] = [hex(32, `trace ${i} ${n}`), hex(16, `root ${i} ${n}`)];
      const failed = status >= 500;
      const error = ERRORS[(i + n) % ERRORS.length]!;
      const time = at + n * 700;
      const inside = { ...about, trace_id: trace, parent_id: root, kind: "client" };
      const fields = { "http.request.method": method, "http.route": route, "http.response.status_code": status, "user.id": `cus_${1000 + (i % 7)}`, "customer.plan": "enterprise", "order.total_cents": 12950, "request_id": hex(16, `r${i}${n}`), "feature.newCheckout": true };
      all.push({ ...about, trace_id: trace, span_id: root, span: `${method} ${route}`, kind: "server", time, durationMs: 420 + n * 10, failed, ...(failed && { message: error.message }), ...fields });
      const statement = STATEMENTS[(i + n) % STATEMENTS.length]!;
      all.push({ ...inside, span_id: hex(16, `sql ${i} ${n}`), span: `pg.query:${statement.split(" ")[0]}`, time: time + 10, durationMs: 90, "db.system": "postgresql", "db.query.text": statement, "server.address": "postgres-primary.internal", "code.filepath": "/app/src/orders/repository.ts", "code.lineno": 12, "code.function": "OrderRepository.load" });
      const command = COMMANDS[(i + n) % COMMANDS.length]!;
      all.push({ ...inside, span_id: hex(16, `redis ${i} ${n}`), span: `redis.${command.split(" ")[0]!.toLowerCase()}`, time: time + 110, durationMs: 2, "db.system": "redis", "redis.command": command, "db.operation.name": command.split(" ")[0] });
      const [asks, host, path, answered, operation] = CALLS[(i + n) % CALLS.length]!;
      all.push({ ...inside, span_id: hex(16, `call ${i} ${n}`), span: `${asks} ${host}`, time: time + 120, durationMs: 240, failed: answered >= 400, "http.request.method": asks, "url.full": `https://${host}${path}`, "server.address": host, "http.response.status_code": answered, ...(operation && { "provider.operation": operation }) });
      all.push({ ...about, trace_id: trace, span_id: root, time: time + 420, level: failed ? "error" : status >= 400 ? "warn" : "info", message: `${method} ${route} ${status}`, method, "route.pattern": route, status, durationMs: 420 + n * 10, outcome: failed ? "failed" : "succeeded", ...fields, ...(failed && { error }) });
    }
    for (const [n, [level, message]] of LINES.entries()) all.push({ ...about, time: at + n * 500, level, message, "app.requestId": hex(12, `l${i}${n}`), ...(level === "error" && { error: ERRORS[i % ERRORS.length] }) });
    for (const [n, kind] of JOBS.entries()) {
      const failed = (i + n) % 5 === 0;
      all.push({ ...about, time: at + n * 900, operation: `task.${kind}`, action: "task.attempt", "task.kind": kind, "task.id": `job_${hex(10, `j${i}${n}`)}`, "task.key": `order:${7000 + i}:v2`, "task.run": 1, "task.attempt": failed ? 3 : 1, outcome: failed ? "failed" : "succeeded", durationMs: 900, reason: failed ? "ADDRESS_REFUSED" : undefined, level: failed ? "error" : "info", message: `${kind} ${failed ? "failed" : "done"}`, ...(failed && { error: ERRORS[n % ERRORS.length] }) });
    }
    const view = { ...about, service: "shop-web", time: at, "page.view": hex(16, `v${i}`), "page.device": i % 2 ? "phone" : "computer", "route.pattern": "/account/orders/:orderId/returns/[returnId]", trace_id: hex(32, `page ${i}`) };
    all.push({ ...view, operation: "page.viewed", message: "page viewed", "page.visit": `visit-${i % 9}`, "vitals.lcp": 2900, "vitals.inp": 340, "vitals.cls": 0.18, "vitals.ttfb": 200, "vitals.fcp": 700, "vitals.inpElement": 'button "Return this parcel"', "vitals.inpScript": "/assets/returns-BxK2.js onClick", "vitals.inpScriptMs": 210, "vitals.lcpElement": "main > section#label > img", "vitals.clsElement": "main > aside.price_list", "load.htmlEnd": 300, "load.scriptsStart": 304, "load.scriptsEnd": 900, "load.largestFile": "/images/label-88121@2x.webp", "load.largestStart": 350, "load.largestEnd": 2800, "page.referrer": "https://www.google.com/" });
    if (i % 3 === 0) all.push({ ...view, time: at + 900, operation: "page.failed", level: "error", message: ERRORS[0]!.message, error: ERRORS[0] });
  }
  return all;
}
