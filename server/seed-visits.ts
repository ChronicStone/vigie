import { customers, drawn, type Customer, visiting } from "../definitions/people/customers.ts";
import { around, badgeBroke, type Event, hex, mishaps, opened, type Route } from "./seed-pages.ts";
import { RELEASES, releaseAt } from "./seed-versions.ts";

/**
 * Who comes to the demo shop: some 2,300 visits a day, most of them in the afternoon, and one page is all that two in five see.
 * Since the release that was to fix the badge of the basket, it breaks on phones, and nobody pays with one.
 */
const [MINUTE, HOUR] = [60_000, 3_600_000];
const A_DAY = 2_270;
type Weighed<Of> = readonly (readonly [Of, number])[];
const pick = <Of>(all: Weighed<Of>): Of => {
  let left = Math.random() * all.reduce((sum, [, weight]) => sum + weight, 0);
  return (all.find(([, weight]) => (left -= weight) < 0) ?? all[0]!)[0];
};

/** `buys`: how much more, or less, than the others they put something in the basket. */
type Source = { says: Record<string, string>; buys: number; on: Weighed<Route>; phone: number };
const HOME: Weighed<Route> = [["/", 1]];
const letter = (name: string) => ({ "page.source": "letter", "page.medium": "email", "page.campaign": name });
const SOURCES: Weighed<Source> = [
  [{ says: { "page.referrer": "www.google.com" }, buys: 1, phone: 0.58, on: [["/products/:slug", 48], ["/", 26], ["/collections/:slug", 18], ["/journal/:article", 8]] }, 41],
  [{ says: {}, buys: 1.6, phone: 0.5, on: [["/", 74], ["/products/:slug", 16], ["/account/orders/:id", 10]] }, 27],
  [{ says: { "page.referrer": "l.instagram.com", "page.source": "instagram", "page.medium": "social", "page.campaign": "Christmas lamps" }, buys: 0.4, phone: 0.97, on: [["/products/:slug", 62], ["/collections/:slug", 38]] }, 6],
  [{ says: { "page.referrer": "l.instagram.com" }, buys: 0.35, phone: 0.96, on: [["/", 46], ["/products/:slug", 54]] }, 8],
  [{ says: letter("Letter of December"), buys: 2.2, phone: 0.55, on: [["/collections/:slug", 60], ["/products/:slug", 40]] }, 9],
  [{ says: { "page.referrer": "www.pinterest.com" }, buys: 0.3, phone: 0.8, on: [["/products/:slug", 70], ["/journal/:article", 30]] }, 4],
  [{ says: { "page.referrer": "chatgpt.com" }, buys: 1.5, phone: 0.35, on: [["/products/:slug", 80], ["/journal/:article", 20]] }, 3],
  [{ says: { "page.referrer": "duckduckgo.com" }, buys: 1, phone: 0.4, on: HOME }, 1.2],
  [{ says: { "page.referrer": "www.facebook.com" }, buys: 0.5, phone: 0.85, on: [["/products/:slug", 1]] }, 0.8],
];
const COUNTRIES: Weighed<readonly [country: string, language: string]> = [
  [["FR", "fr"], 73], [["BE", "fr"], 7], [["BE", "nl"], 4], [["CH", "fr"], 4], [["CH", "de"], 3], [["DE", "de"], 4], [["LU", "fr"], 0.9], [["GB", "en"], 0.8], [["ES", "es"], 0.7], [["IT", "it"], 0.7], [["NL", "nl"], 0.5], [["US", "en"], 0.4], [["CA", "fr"], 0.3], [["AT", "de"], 0.2], [["PT", "pt"], 0.2], [["DK", "da"], 0.1], [["SE", "sv"], 0.1], [["IE", "en"], 0.1],
];
type With = readonly [browser: string, system: string];
const PHONES: Weighed<With> = [[["Safari 26", "iOS"], 52], [["Chrome 142", "Android"], 34], [["Samsung 29", "Android"], 9], [["Chrome 142", "iOS"], 5]];
const COMPUTERS: Weighed<With> = [[["Chrome 142", "Windows"], 40], [["Chrome 142", "macOS"], 18], [["Safari 26", "macOS"], 17], [["Edge 142", "Windows"], 13], [["Firefox 145", "Windows"], 10], [["Firefox 145", "Linux"], 2]];
const TABLETS: Weighed<With> = [[["Safari 26", "iPadOS"], 80], [["Chrome 142", "Android"], 20]];

/** Where they go from a page, and what they press for it. Nothing: they leave. The basket and what comes after are in `walk`. */
type Way = { to: Route; press: string } | null;
const to = (to: Route, press: string): Way => ({ to, press });
const lamp = to("/products/:slug", 'link "Lamp Halo"');
const lamps = to("/collections/:slug", 'link "Christmas lamps"');
const found = to("/search", 'button "Search"');
const WAYS: Partial<Record<Route, Weighed<Way>>> = {
  "/": [[null, 38], [lamps, 27], [found, 20], [lamp, 13], [to("/journal/:article", 'link "How a lamp is made"'), 2]],
  "/collections/:slug": [[lamp, 62], [null, 30], [found, 8]],
  "/search": [[lamp, 74], [null, 16], [lamps, 10]],
  "/products/:slug": [[null, 47], [to("/products/:slug", 'link "Lamp Crescent"'), 17], [lamps, 17], [found, 13], [to("/", 'link "Comptoir Lune"'), 6]],
  "/journal/:article": [[null, 71], [lamp, 29]],
  "/account/orders/:id": [[null, 70], [to("/", 'link "Comptoir Lune"'), 30]],
};
/** Half of them stay less, in seconds. */
const STAYS: Record<Route, number> = { "/": 26, "/products/:slug": 64, "/collections/:slug": 47, "/search": 34, "/journal/:article": 118, "/basket": 41, "/checkout": 96, "/account/orders/:id": 32 };
const LOOKS: Partial<Record<Route, Weighed<string>>> = {
  "/products/:slug": [['button "Size"', 57], ['button "Photo"', 43]], "/collections/:slug": [['button "Filter"', 60], ['button "Sort"', 40]], "/basket": [['button "Remove"', 1]], "/account/orders/:id": [['button "Track"', 1]],
};

type Step = { route: Route; ms: number; presses: string[] };
/** The pages of one visit, in order. */
function walk(first: Route, buys: number): Step[] {
  const steps: Step[] = [];
  let [route, holds] = [first, false];
  while (steps.length < 14) {
    const step: Step = { route, ms: Math.round(around(STAYS[route] * 1000, 1.5)), presses: [] };
    steps.push(step);
    const looks = LOOKS[route];
    if (looks && Math.random() < 0.35) step.presses.push(pick(looks));
    const go = (next: Route, press: string) => { step.presses.push(press); route = next; };
    if (route === "/checkout") {
      if (Math.random() < 0.66) step.presses.push(PAY);
      break;
    }
    if (route === "/basket") {
      if (Math.random() < 0.61) go("/checkout", 'button "Pay"');
      else if (Math.random() < 0.3) go("/collections/:slug", 'link "Christmas lamps"');
      else break;
      continue;
    }
    if (route === "/products/:slug" && !holds && Math.random() < 0.11 * buys) {
      holds = true;
      step.presses.push('button "Add to basket"');
      if (Math.random() < 0.8) { go("/basket", 'link "Basket"'); continue; }
    }
    const way = pick(WAYS[route]!);
    if (!way) break;
    go(way.to, way.press);
  }
  return steps;
}
const PAY = 'button "Confirm"';

/** What a page asks of the shop when somebody pays: seed() has the work of it, and says how long it took and what it answered. */
export type Paying<Work> = (at: number, asked: { trace: string; parent: string; customer: Customer; fails?: boolean }) => { ms: number; status: number; work: Work };
type Someone = { source: Source; country: readonly [string, string]; device: "phone" | "computer" | "tablet"; by: With; customer?: Customer };

/** The afternoon has eight times the night, and no two days are the same. */
const curve = (hour: number) => 0.12 + 0.88 * (0.5 - 0.5 * Math.cos(((hour - 3.5) / 24) * 2 * Math.PI)) ** 1.15;
const USUAL = Array.from({ length: 24 }, (_, hour) => curve(hour)).reduce((sum, one) => sum + one, 0) / 24;
/** How many come in a minute. It grows by a twelfth from one week to the next. */
function aMinute(at: number, now: number) {
  const day = new Date(at).setHours(0, 0, 0, 0);
  const hour = (at - day) / HOUR;
  return (A_DAY / 1440) * (curve(hour) / USUAL) * (0.92 + 0.16 * drawn("visits", day)) * (0.95 + 0.1 * drawn("visits", day, Math.floor(hour / 2))) * 1.08 ** ((at - now) / (7 * 24 * HOUR));
}
const BADGE = RELEASES.find(([, , title]) => title === "Fix the cart badge")![1];

/** The visits of the shop, as they go on: those of the past at once, then those that are there now, a page at a time. */
export class Visits<Work> {
  #coming: Event[] = [];
  #paying: { at: number; trace: string; work: Work }[] = [];
  constructor(private readonly shop: { environment: string; /** When the demo was filled. Releases are counted from there. */ now: number; paying: Paying<Work>; from: number; /** Before this, a page is an event without the span of its load. */ traced: number }) {}

  /** What the pages said until this moment, the oldest first, and what the shop did for those who paid. Those that are open say the rest later. */
  until(time: number): { events: Event[]; paid: { at: number; trace: string; work: Work }[] } {
    const { from, now } = this.shop;
    for (let at = from; at < time; at += MINUTE) {
      const minutes = Math.min(MINUTE, time - at) / MINUTE;
      const count = Math.floor(aMinute(at, now) * minutes + Math.random());
      for (let i = 0; i < count; i++) this.#visit(at + Math.random() * minutes * MINUTE, this.#someone(at));
    }
    this.shop.from = time;
    const isOver = ({ time: at, "page.stayedMs": stayed = 0 }: Event) => at + Number(stayed) <= time;
    const events = this.#coming.filter(isOver).sort((a, b) => a.time - b.time);
    const paid = this.#paying.filter(({ at }) => at <= time);
    this.#coming = this.#coming.filter((event) => !isOver(event));
    this.#paying = this.#paying.filter(({ at }) => at > time);
    return { events, paid };
  }

  /** The one to open first: three presses from a photo on Instagram to a card that is refused twice. */
  cannotPay(began: number) {
    const camille = customers.find(({ personName }) => personName.startsWith("Camille "))!;
    const [source] = SOURCES.find(([{ says }]) => says["page.campaign"] === "Christmas lamps")!;
    const steps: Step[] = [
      { route: "/collections/:slug", ms: 34_000, presses: ['link "Lamp Halo"'] },
      { route: "/products/:slug", ms: 62_000, presses: ['button "Size"', 'button "Add to basket"', 'link "Basket"'] },
      { route: "/basket", ms: 30_000, presses: ['button "Pay"'] },
      { route: "/checkout", ms: 226_000, presses: [PAY, PAY] },
    ];
    this.#visit(began, { source, country: ["FR", "fr"], device: "phone", by: ["Chrome 142", "Android"], customer: camille }, steps, true);
  }

  #someone(at: number): Someone {
    const source = pick(SOURCES);
    const device = Math.random() < source.phone ? "phone" : Math.random() < 0.12 ? "tablet" : "computer";
    return { source, device, country: pick(COUNTRIES), by: pick(device === "phone" ? PHONES : device === "tablet" ? TABLETS : COMPUTERS), customer: Math.random() < 0.2 ? visiting(at) : undefined };
  }

  #visit(began: number, { source, country, device, by, customer }: Someone, steps?: Step[], isRefused = false) {
    const { environment, now, paying, traced } = this.shop;
    const visit = hex(8);
    const { version, since } = releaseAt(began, now);
    const isNew = version === releaseAt(now, now).version;
    const badge = !isRefused && device === "phone" && since >= now - BADGE * HOUR;
    let [at, before] = [Math.round(began), undefined as Route | undefined];
    steps ??= walk(pick(source.on), source.buys * (device === "phone" ? 0.85 : 1.3));
    for (const { route, ms, presses } of steps) {
      // The shop asks who they are before it takes their money.
      if (route === "/checkout") customer ??= visiting(at);
      const about: Event = {
        time: at, service: "shop-web", environment, release: version, trace_id: hex(16), "route.pattern": route, "page.visit": visit, "page.view": hex(8), "page.device": device, "page.browser": by[0], "page.system": by[1], "page.country": country[0], "page.language": country[1],
        ...(before ? { "page.from": before } : source.says), ...(customer && { user: { id: customer.person } }),
      };
      const more = mishaps(route, about, isNew);
      if (badge && route === "/products/:slug" && Math.random() < 0.13) more.push(badgeBroke(about, Math.min(ms, 700)));
      let broken = 0;
      const clicks = presses.map((name, i) => {
        const after = Math.round((ms * (i + 1 + Math.random() * 0.5)) / (presses.length + 1));
        if (badge && name === PAY) more.push(badgeBroke(about, after + 40));
        if (name !== PAY || badge) return { name, at: after };
        const [trace, parent] = [hex(16), hex(8)];
        const { ms: took, status, work } = paying(at + after + 30, { trace, parent, customer: customer!, fails: isRefused || undefined });
        this.#paying.push({ at: at + after + 30 + took, trace, work });
        if (status >= 500) broken++;
        more.push({ time: at + after + 12, service: "shop-web", environment, release: version, trace_id: trace, span_id: parent, span: "POST /v1/orders/:id/checkout", kind: "client", durationMs: Math.round(took + 48), failed: status >= 500, "http.request.method": "POST", "http.response.status_code": status, "url.template": "/v1/orders/:id/checkout" });
        return { name, at: after, trace };
      });
      const { load, viewed } = opened(route, about, { isPhone: device === "phone", isNew, pressed: presses.at(-1) });
      if (at >= traced) this.#coming.push(load);
      this.#coming.push({ ...viewed, "page.stayedMs": ms, ...(clicks.length && { "page.clicks": clicks }), ...(broken && { "calls.broken": broken }) }, ...more);
      at += ms;
      before = route;
    }
  }
}
