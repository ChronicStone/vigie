/** The same shop on Nest. VIGIE says where the first line of the installer is: before theirs, after it, or nowhere. */
import "reflect-metadata";
const { VIGIE, THEIRS } = process.env;
if (VIGIE === "first") await import("@vigiejs/nestjs/register");
if (THEIRS) await import(THEIRS);
if (VIGIE === "last") await import("@vigiejs/nestjs/register");
const { trace } = await import("@opentelemetry/api");
const { Controller, Get, Injectable, Module, Param } = await import("@nestjs/common");
const { NestFactory } = await import("@nestjs/core");
const modules = VIGIE ? [(await import("@vigiejs/nestjs")).VigieModule.forRoot()] : [];
const jobs = VIGIE ? await import("@vigiejs/nestjs") : undefined;

/** What a decorator does, for a file that no compiler reads. */
const on = (type, method, path) => Get(path)(type.prototype, method, Object.getOwnPropertyDescriptor(type.prototype, method));
class Shop {
  stock() {
    return { left: 3 };
  }
  async order(id) {
    trace.getActiveSpan()?.setAttribute("order.id", id);
    await trace.getTracer("shop").startActiveSpan("price", async (span) => (await Promise.resolve(), span.end()));
    await jobs?.runJob({ kind: "receipts.send", id }, async () => {});
    return (await fetch(`http://127.0.0.1:${port}/stock`)).json();
  }
}
on(Shop, "stock", "/stock");
on(Shop, "order", "/orders/:id");
Param("id")(Shop.prototype, "order", 0);
Injectable()(Shop);
Controller()(Shop);
class App {}
Module({ controllers: [Shop], imports: modules })(App);

const app = await NestFactory.create(App, { logger: false });
await app.listen(0, "127.0.0.1");
const { port } = app.getHttpServer().address();
console.log(`port ${port}`);
