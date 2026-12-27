/** How fast the pages of the demo shop open and answer. Its newest release put a price widget on the product page, and a press there answers three times later. */
type Page = { paint: number; press: number; shift: number; largest: string; file?: string };
const PAGES = {
  "/": { paint: 760, press: 58, shift: 0.002, largest: "main > h1" },
  "/products/:slug": { paint: 1180, press: 96, shift: 0.014, largest: "main > section#photo > img", file: "/images/hero.webp" },
  "/collections/:slug": { paint: 2350, press: 71, shift: 0.031, largest: "main > ul#lamps > li > img", file: "/images/lamps.webp" },
  "/search": { paint: 910, press: 88, shift: 0.006, largest: "main > ul#found > li > img", file: "/images/lamps.webp" },
  "/journal/:article": { paint: 820, press: 49, shift: 0.004, largest: "main > article > img", file: "/images/journal.webp" },
  "/basket": { paint: 900, press: 78, shift: 0.008, largest: "main > h1" },
  "/checkout": { paint: 820, press: 84, shift: 0.001, largest: "main > form" },
  "/account/orders/:id": { paint: 640, press: 52, shift: 0, largest: "main > h1" },
} satisfies Record<string, Page>;
export type Route = keyof typeof PAGES;
export type Event = Record<string, unknown> & { time: number };

export const hex = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");
/** Most are near it, and a few far above. */
export const around = (value: number, spread = 0.55) => value * Math.exp((Math.random() + Math.random() + Math.random() - 1.5) * spread);
const round = (value: number) => Math.round(value * 10) / 10;

/** What a page says when it opens, and when it is left: `about` is on both. `pressed`: the last button. */
export function opened(route: Route, about: Event, { isPhone, isNew, pressed }: { isPhone: boolean; /** Since the release with the widget. */ isNew: boolean; pressed?: string }) {
  const page: Page = PAGES[route];
  const widget = isNew && route === "/products/:slug";
  const slower = pressed?.includes("Photo") ? 0.31 : pressed?.includes("Size") ? 0.66 : 1.2;
  const ttfb = around(140);
  const html = ttfb + around(150);
  const scripts = html + around(widget ? 580 : 460);
  const paint = around(page.paint) * (isPhone ? 1.08 : 0.86);
  const load = { ...about, span: `load ${route}`, span_id: hex(8), durationMs: round(Math.max(paint, scripts + 190)) };
  const viewed = {
    ...about, operation: "page.viewed", durationMs: round(paint), "page.how": "load", "page.rendered": "server",
    "vitals.lcp": round(paint), "vitals.lcpElement": page.largest, "vitals.fcp": round(Math.min(paint, around(420))), "vitals.ttfb": round(ttfb), "vitals.cls": Math.round(around(page.shift) * 1e4) / 1e4, "vitals.clsElement": page.shift > 0.01 ? "main > aside#price" : undefined,
    ...(pressed && { "vitals.inp": Math.round(around(widget ? 250 * slower : page.press * slower) * (isPhone ? 1.18 : 0.62)), "vitals.inpElement": pressed, "vitals.inpScript": widget && slower > 0.5 ? "/assets/price-widget.js refresh" : "/assets/app.js onClick", "vitals.inpScriptMs": round(around(widget && slower > 0.5 ? 248 : 31)) }),
    "load.htmlEnd": round(html), "load.scriptsStart": round(html + 4), "load.scriptsEnd": round(scripts), ...(page.file && { "load.largestFile": page.file, "load.largestStart": round(html + around(60)), "load.largestEnd": round(paint - 20) }), "hydration.start": round(scripts + 6), "hydration.ms": round(around(184)),
  };
  return { load, viewed };
}

type Broke = { name: string; message: string; stack: string };
const failed = (about: Event, after: number, error: Broke): Event => ({ ...about, time: about.time + after, operation: "page.failed", level: "error", message: error.message, error });

/** On a phone the badge of the basket is drawn before the basket is there, since the release that was to mend it. */
export const badgeBroke = (about: Event, after: number) => failed(about, after, { name: "TypeError", message: "The basket has no count yet", stack: "TypeError: The basket has no count yet\n    at CartBadge (src/cart/badge.tsx:18:24)\n    at Header (src/layout/header.tsx:42:11)\n    at App (src/app.tsx:27:7)" });
/** What goes wrong on a few pages of any shop. */
export function mishaps(route: Route, about: Event, isNew: boolean): Event[] {
  const some: Event[] = [];
  if (Math.random() < 0.001) some.push(failed(about, 6_000, { name: "TypeError", message: "Failed to fetch dynamically imported module", stack: "TypeError: Failed to fetch dynamically imported module\n    at Reviews (src/products/reviews.tsx:9:3)" }));
  if (isNew && route === "/products/:slug" && Math.random() < 0.004) some.push(failed(about, 900, { name: "HydrationMismatch", message: "The page of the server was not the one of the browser", stack: "    at Price (src/products/price.tsx:14:9)\n    at ProductPage (src/pages/product.tsx:31:5)" }));
  if (isNew && route !== "/" && Math.random() < 0.001) some.push({ ...about, time: about.time + 3_000, operation: "page.asset_failed", level: "error", message: "/assets/gallery.js did not load", "asset.name": "/assets/gallery.js", "asset.kind": "chunk", error: { name: "FileNotLoaded", message: "A file of the app is not there any more", fingerprint: "page.asset_failed" } });
  if (route === "/products/:slug" && Math.random() < 0.005) some.push({ ...about, time: about.time + 9_000, operation: "page.click_ignored", level: "warn", message: 'button "Compare" did nothing', "click.on": 'button "Compare"', "click.times": 1, reason: "NOTHING_HAPPENED" });
  return some;
}
