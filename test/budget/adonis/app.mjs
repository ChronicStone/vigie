/** An Adonis app in one file. `WITH=vigie`: what `node ace add @vigiejs/adonis` writes. */
import "./probe.mjs";

const isFollowed = process.env.WITH === "vigie";
let vigie;
if (isFollowed) {
  const { defineConfig } = await import("@vigiejs/adonis");
  vigie = defineConfig({ url: process.env.VIGIE_URL, key: process.env.VIGIE_KEY, service: "budget", environment: "production", release: "1.0.0" });
  await (await import("@vigiejs/adonis/start")).start(vigie);
}
await import("reflect-metadata");
const { Ignitor } = await import("@adonisjs/core");
const { defineConfig: http } = await import("@adonisjs/core/http");
const { defineConfig: encryption, drivers } = await import("@adonisjs/core/encryption");

const ignitor = new Ignitor(new URL(".", import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: "a".repeat(32), http: http({ generateRequestId: true }) },
    encryption: encryption({ default: "gcm", list: { gcm: drivers.aes256gcm({ id: "gcm", keys: ["a".repeat(32)] }) } }),
    logger: { default: "app", loggers: { app: { enabled: true, level: "info", destination: { write: (line) => process.stderr.write(line) } } } },
    ...(vigie && { vigie }),
  });
  app.rcContents({
    providers: [() => import("@adonisjs/core/providers/app_provider"), ...(isFollowed ? [() => import("@vigiejs/adonis/vigie_provider")] : [])],
    commands: [],
  });
  void app.booted(async () => {
    const [router, server] = [await app.container.make("router"), await app.container.make("server")];
    if (isFollowed) server.use([() => import("@vigiejs/adonis/vigie_middleware")]);
    router.get("/orders/:id", async ({ params, logger }) => {
      await shop.wait();
      logger.info({ order: params.id, items: 3 }, "order read");
      return { id: params.id, rows: shop.rows };
    });
  });
});
process.env.HOST = "127.0.0.1";
process.env.PORT = "0";
await ignitor.httpServer().start();
isHere((await ignitor.getApp().container.make("server")).getNodeServer().address().port);
