import { defineMonitor } from "@vigiejs/sdk/v1";

/** Our own public routes only. Provider endpoints are left out: they count our calls, and a probe every minute would spend that budget. */
export const api = defineMonitor({ id: "api", name: "API", url: "https://api.comptoir-lune.example/ready", expect: 200 });
export const app = defineMonitor({ id: "app", name: "App", url: "https://app.comptoir-lune.example" });
export const shop = defineMonitor({ id: "shop", name: "Shop", url: "https://shop.comptoir-lune.example", expect: 200, good: { within: 5000, contains: "Add to cart", certificate: 14 } });
