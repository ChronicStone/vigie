import { customers } from "../definitions/people/customers.ts";

/** What the pages of the demo shop send when they break: as a Sentry SDK sends it, with what the person did just before. */
type Did = readonly [secondsBefore: number, crumb: Record<string, unknown>];
const open = (from: string, to: string) => ({ category: "navigation", data: { from, to } });
const click = (message: string) => ({ category: "ui.click", message });
const ask = (method: string, url: string, status_code: number) => ({ category: "fetch", type: "http", data: { method, url, status_code } });
const say = (message: string) => ({ category: "console", level: "warning", message });

const BROKEN = {
  type: "TypeError",
  value: "The price of a line is missing",
  page: "/cart",
  frames: [["CartPage", "src/pages/cart.tsx", 41, 18], ["CartLines", "src/cart/cart_lines.tsx", 27, 9], ["lineTotal", "src/cart/line_total.ts", 12, 31]] as const,
  before: [
    [41, open("/", "/products/lamp-crescent")],
    [32.4, ask("GET", "/v1/products/lamp-crescent", 200)],
    [18.2, click('button "Add to cart"')],
    [18, ask("POST", "/v1/cart", 200)],
    [3.1, open("/products/lamp-crescent", "/cart")],
    [0.9, ask("GET", "/v1/cart", 200)],
    [0.1, say("Line 3 has no price")],
  ] as readonly Did[],
};

const event = (at: number, customer: (typeof customers)[number], environment: string, version: string) => ({
  event_id: crypto.randomUUID().replaceAll("-", ""),
  timestamp: at / 1000,
  platform: "javascript",
  level: "error",
  environment,
  release: version,
  transaction: BROKEN.page,
  user: { id: customer.person },
  request: { url: `https://comptoir-lune.example${BROKEN.page}` },
  contexts: { browser: { name: "Chrome", version: "142" }, os: { name: "macOS" } },
  exception: { values: [{ type: BROKEN.type, value: BROKEN.value, mechanism: { type: "onerror", handled: false }, stacktrace: { frames: BROKEN.frames.map(([fn, filename, lineno, colno]) => ({ function: fn, filename, lineno, colno, in_app: true })) } }] },
  breadcrumbs: BROKEN.before.map(([seconds, crumb]) => ({ timestamp: at / 1000 - seconds, level: "info", ...crumb })),
});

/** It came with the newest release, whose cart asks for the price of each line by itself. */
export async function seedBrowser({ target, environment, version, since, now = Date.now(), key }: { target: string; environment: string; version: string; /** When that release went out. */ since: number; now?: number; key?: string }) {
  for (const [i, part] of [0.06, 0.21, 0.3, 0.52, 0.55, 0.78, 0.93].entries()) {
    const sent = await fetch(`${target}/shop-web/api/1/store/`, { method: "POST", headers: { "content-type": "application/json", ...(key && { "x-sentry-auth": `Sentry sentry_key=${key.replace(/^Bearer /, "")}` }) }, body: JSON.stringify(event(since + part * (now - since), customers[(i * 3) % 12]!, environment, version)) });
    if (!sent.ok) throw new Error(`The errors of the pages: ${sent.status} ${await sent.text()}`);
  }
}
