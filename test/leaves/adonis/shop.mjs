/** A shop in Adonis, in one file. */
import { defineConfig as vigieConfig } from "@vigiejs/adonis";
import { start } from "@vigiejs/adonis/start";

const { CARRIER_URL, DATABASE_URL, FOLLOWS_PG, REDIS_URL, VIGIE_KEY, VIGIE_URL } = process.env;
// Bun tells nobody what it loads: there, an app gives what it wants followed.
const given = process.versions.bun
  ? { http: (await import("node:http")).default, redis: (await import("ioredis")).default, pg: (await import("pg")).default }
  : FOLLOWS_PG && { pg: (await import("pg")).default };
const vigie = vigieConfig({ url: VIGIE_URL, key: VIGIE_KEY, service: "shop", environment: "production", release: "4.2.0", ignore: { paths: ["/quiet"] }, ...(given && { follow: given }) });
await start(vigie);
await import("reflect-metadata");
const { Exception } = await import("@adonisjs/core/exceptions");
const { Ignitor } = await import("@adonisjs/core");
const { defineConfig: http, ExceptionHandler } = await import("@adonisjs/core/http");
const { defineConfig: encryption, drivers } = await import("@adonisjs/core/encryption");
const { metrics, trace } = await import("@opentelemetry/api");
const { default: Redis } = await import("ioredis");
const { default: knex } = await import("knex");
const { default: pg } = await import("pg");

const sql = knex({ client: "pg", connection: DATABASE_URL, pool: { min: 1, max: 1 } });
await sql.raw("SELECT 1");
const db = new pg.Pool({ connectionString: DATABASE_URL, max: 1, idleTimeoutMillis: 0 });
await db.query("SELECT 1");
const redis = new Redis(REDIS_URL);
const sold = metrics.getMeter("shop").createCounter("shop.sold");

const does = {
  async read({ log }) {
    const [row] = await sql.select(sql.raw("? as cup", ["blue"]));
    await redis.set("session:8f2c", "ann");
    const { status } = await fetch(`${CARRIER_URL}/labels/7?key=s3cret`);
    log.set({ order: { id: "o_7", cups: 2 } });
    return { ...row, status };
  },
  async pool() {
    return (await db.query("SELECT $1::text AS cup", ["blue"])).rows[0];
  },
  async said() {
    sold.add(2, { cup: "blue" });
    return trace.getTracer("shop").startActiveSpan("wrap the cup", async (span) => {
      span.setAttribute("paper", "blue").addEvent("folded", { times: 3 });
      span.end();
      return "wrapped";
    });
  },
  async refused() {
    throw new Exception("Ann has no order 9", { status: 422, code: "E_NO_ORDER" });
  },
  async broken() {
    return sql("nowhere").select("*");
  },
  async stream({ response }) {
    response.response.writeHead(200, { "content-type": "text/event-stream" });
    response.response.end("data: a cup\n\n");
  },
};

/** As @adonisjs/auth leaves whoever is signed in. */
class SignIn {
  handle(ctx, next) {
    if (ctx.request.header("cookie") === "session=ann") ctx.auth = { user: { id: 7, email: "ann@customer.example", role: "customer" } };
    return next();
  }
}

const ignitor = new Ignitor(new URL(".", import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: "a".repeat(32), http: http({ generateRequestId: true }) },
    encryption: encryption({ default: "gcm", list: { gcm: drivers.aes256gcm({ id: "gcm", keys: ["a".repeat(32)] }) } }),
    logger: { default: "app", loggers: { app: { enabled: true, level: "info", destination: { write: (line) => process.stderr.write(line) } } } },
    vigie,
  });
  app.rcContents({
    providers: [() => import("@adonisjs/core/providers/app_provider"), () => import("@vigiejs/adonis/vigie_provider")],
    commands: [],
  });
  void app.booted(async () => {
    const [router, server] = [await app.container.make("router"), await app.container.make("server")];
    server.errorHandler(async () => ({ default: class extends ExceptionHandler {} }));
    server.use([() => import("@vigiejs/adonis/vigie_middleware"), async () => ({ default: SignIn })]);
    router.get("/does/:what", (ctx) => {
      ctx.logger.info({ what: ctx.params.what }, "asked");
      return does[ctx.params.what](ctx);
    }).as("shop.does");
    router.get("/health", () => "ok");
    router.get("/quiet", () => "ok");
    router.get("/cup.svg", () => "a cup");
    router.route("/does/:what", ["OPTIONS"], () => "ok");
  });
});
process.env.HOST = "127.0.0.1";
process.env.PORT = "0";
await ignitor.httpServer().start();
const app = ignitor.getApp();
// As its bin/server.ts does.
app.listen("SIGTERM", () => app.terminate());
app.terminating(() => Promise.all([sql.destroy(), db.end(), redis.quit()]));
console.log(`HERE ${JSON.stringify({ adonis: (await app.container.make("server")).getNodeServer().address().port })}`);
