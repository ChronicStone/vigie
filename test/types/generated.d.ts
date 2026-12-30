/** What the adapters write from the routes of an app, and the Vite plugin from its router and the buttons it finds. */
import "@vigiejs/sdk";

declare module "@vigiejs/sdk" {
  interface Routes {
    "orders.pay": { id: string };
    "orders.show": { id: string };
    "carriers.webhook": { orderId: string };
    "shares.create": {};
    "members.invite": {};
  }
  interface Pages {
    "/": {};
    "/products/:slug": { slug: string };
    "/cart": {};
    "/thanks/:id": { id: string };
    "/reports": {};
  }
  interface Clicks {
    "Add to basket": true;
    "Pay now": true;
  }
}
