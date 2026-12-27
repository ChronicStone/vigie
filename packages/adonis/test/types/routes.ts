/** An Adonis 7 app writes the names of its routes. They complete in `route()`, with their params. */
import { route, vigie } from "@vigiejs/sdk";
import { defineConfig } from "../../index.js";

declare module "@adonisjs/core/types/http" {
  interface RoutesList {
    ALL: { "orders.pay": { paramsTuple: [string]; params: { id: string } }; "orders.index": { paramsTuple?: []; params?: {} } };
  }
}

vigie.flow("order", { steps: { paid: { on: route("orders.pay"), id: ({ params }) => params.id }, listed: route("orders.index") } });
// @ts-expect-error no route has this name
route("orders.pays");
// @ts-expect-error the param is `id`
vigie.flow("b", { steps: { paid: { on: route("orders.pay"), id: ({ params }) => params.orderId } } });
export default defineConfig({ service: "shop", environment: "production", definitions: () => import("./routes.js") });
