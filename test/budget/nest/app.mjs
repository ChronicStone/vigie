/** What TypeScript would write of its decorators, by hand, so that nothing is built. `WITH=vigie`: the two lines of its docs. */
import "./probe.mjs";

const isFollowed = process.env.WITH === "vigie";
if (isFollowed) await import("@vigiejs/nestjs/register");
await import("reflect-metadata");
const { Controller, Get, Logger, Module, Param } = await import("@nestjs/common");
const { NestFactory } = await import("@nestjs/core");

class Orders {
  log = new Logger("Orders");
  async read(id) {
    await shop.wait();
    this.log.log({ message: "order read", order: id, items: 3 });
    return { id, rows: shop.rows };
  }
}
Param("id")(Orders.prototype, "read", 0);
Get(":id")(Orders.prototype, "read", Object.getOwnPropertyDescriptor(Orders.prototype, "read"));
Controller("orders")(Orders);
class App {}
Module({ controllers: [Orders], imports: isFollowed ? [(await import("@vigiejs/nestjs")).VigieModule.forRoot()] : [] })(App);

const app = await NestFactory.create(App);
await app.listen(0, "127.0.0.1");
isHere(app.getHttpServer().address().port);
