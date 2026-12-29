import type { Place, PlaceKind, TrafficMap } from "../../server/api/map.ts";

const NAMES = ["gateway", "catalogue-api", "cart-api", "search-api", "accounts-api", "checkout-api", "pricing-api", "stock-api", "media-api", "orders-api", "invoices-api", "returns-api", "reviews-api", "partners-api", "customer-notifications", "international-tax", "loyalty-api", "gift-cards", "shipping-quotes", "address-lookup"];
const PARTS = ["Public", "Admin", "Imports", "Lookup", "Webhooks", "Reports"];
const HOSTS = ["Paynest", "Openai", "Parcelo", "Tallio", "Pipedeck", "Mapline", "Signly", "Taxbox"];

/**
 * A company of many services, the same each time: a gateway before them, one database and one cache for all, one service in three with
 * its own queue and its own worker, one in three with a provider that only it calls, and a few troubles in the middle.
 */
export function manyMap(services = 40): TrafficMap {
  const STEPS = 24;
  const times = Array.from({ length: STEPS }, (_, i) => Date.UTC(2026, 11, 28, i));
  const places: Place[] = [];
  const ribbons: TrafficMap["ribbons"] = [];
  const through: TrafficMap["through"] = [];
  const add = (kind: PlaceKind, id: string, name: string, rate: number, more: Partial<Place> = {}) => { places.push({ id: `${kind}:${id}`, kind, name, calls: times.map((_, i) => rate * 60 * (0.4 + 0.6 * Math.abs(Math.sin((i + id.length) / 4)))), failed: times.map(() => (more.trouble?.share ?? 0) * rate * 20), p95: 20 + (rate % 90), ...more }); return `${kind}:${id}`; };
  const tie = (from: string, to: string, rate: number, share = 0) => void ribbons.push({ from, to, calls: rate * 1440, failed: rate * 1440 * share });
  for (const [id, name, rate] of [["browsers", "Browsers", 410], ["apps", "Apps", 96], ["keys", "API keys", 38], ["schedules", "Schedules", 6]] as const) add("caller", id, name, rate);
  add("database", "postgresql", "Postgres", 1840, { fact: "31 of 48 connections" });
  add("cache", "redis", "Redis", 960);
  add("provider", "mail.example", "Postwing", 9, { trouble: { at: times[18]!, says: "Refuses", share: 0.518 } });
  for (let s = 0; s < services; s++) {
    const name = `${NAMES[s % NAMES.length]}${s < NAMES.length ? "" : `-${Math.floor(s / NAMES.length) + 1}`}`;
    const rate = Math.max(0.4, 540 / (1 + s) ** 1.2);
    const bad = s === 5;
    const service = add("service", name, name, rate, { machines: s % 9 === 1 ? 24 : 2, ...(bad && { trouble: { at: times[19]!, says: "Fails", share: 0.091 } }) });
    const modules = PARTS.slice(0, 2 + (s % 5)).map((part, i) => add("module", `${name}/${part}`, part, rate / (i + 2), { in: service, ...(bad && i === 1 && { trouble: { at: times[19]!, says: "Fails", share: 0.209 } }) }));
    for (const caller of s % 3 === 0 ? ["browsers", "apps"] : s % 3 === 1 ? ["browsers"] : ["keys"]) tie(`caller:${caller}`, modules[0]!, rate / 3);
    if (s && s < 9) tie("module:gateway/Public", modules[0]!, rate / 2);
    for (let t = 0; t < 1 + (s % 4); t++) { const table = `table:postgresql/${["price", "order", "account", "stock", "session"][(s + t) % 5]}`; if (!places.some(({ id }) => id === table)) add("table", table.slice(6), table.slice(17), 60, { in: "database:postgresql" }); tie(modules[t % modules.length]!, table, rate * (2 - t / 4)); }
    if (s % 2) tie(modules[1]!, "cache:redis", rate);
    const owns = s % 3 === 1;
    if (s % 3 === 2) tie(modules[1]!, add("provider", `api.${name}.example`, `${HOSTS[s % HOSTS.length]} ${s}`, rate / 20), rate / 20);
    if (!owns && s % 4) continue;
    // Its own queue and its own worker, or one queue more for the workers that everybody shares.
    const late = s === 4 || s === 8;
    const queue = add("queue", `${name}.sync`, `${name}.sync`, rate / 9, { waiting: late ? 1204 : s % 6, oldest: 34 * 60_000, noun: "runs", ...(late && { trouble: { at: times[18]!, says: "Blocked", by: s === 4 ? "provider:mail.example" : "worker:jobs/worker-2" } }) });
    tie(modules[1]!, queue, rate / 9);
    const silent = { last: times[18]!, stopped: true, running: 1, slots: 4, calls: times.map(() => 0) };
    const worker = owns ? `worker:${name}` : `worker:jobs/worker-${s === 8 ? 2 : 1}`;
    if (!places.some(({ id }) => id === worker)) add("worker", worker.slice(7), owns ? `${name}-worker` : worker.slice(12), rate / 9, { in: service, processes: [worker === "worker:jobs/worker-2" ? { ...silent, name: "worker-2" } : { ...silent, name: worker, stopped: false, running: 3 }], ...(worker === "worker:jobs/worker-2" && { trouble: { at: times[18]!, says: "Silent" } }) });
    tie(queue, worker, rate / 9);
    if (s === 4 || s === 1 || s === 0) { tie(worker, "provider:mail.example", 4, 0.5); through.push({ queue, to: "provider:mail.example", calls: 4 * 1440 }); }
    tie(worker, "table:postgresql/order", rate / 9);
  }
  return { times, step: 3_600_000, minutes: 1440, places, ribbons, through, routes: [] };
}
