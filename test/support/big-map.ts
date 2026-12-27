import type { Place, PlaceKind, TrafficMap } from "../../server/api/map.ts";

/** A map of any size, the same each time: many of everything, long names, and a few troubles in the middle of it. */
export function bigMap({ services = 40, modules = 6, queues = 120, workers = 14, providers = 60, tables = 80, databases = 1 }: Partial<Record<"services" | "modules" | "queues" | "workers" | "providers" | "tables" | "databases", number>> = {}): TrafficMap {
  let seed = 7;
  const next = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
  const STEPS = 60;
  const times = Array.from({ length: STEPS }, (_, i) => Date.UTC(2026, 11, 25, 9, i));
  const places: Place[] = [];
  const add = (id: string, kind: PlaceKind, name: string, rate: number, more: Partial<Place> = {}) => { places.push({ id, kind, name, calls: times.map(() => rate), failed: times.map(() => 0), p95: 40, ...more }); return id; };
  const ribbons: TrafficMap["ribbons"] = [];
  const through: TrafficMap["through"] = [];
  const tie = (from: string, to: string, rate: number, failed = 0) => { if (!ribbons.some((one) => one.from === from && one.to === to)) ribbons.push({ from, to, calls: rate * STEPS, failed: failed * STEPS }); };
  const long = ["customer notifications", "international tax rules", "checkout", "stock", "search", "subscription renewals"];

  const code: string[] = [];
  for (let s = 0; s < services; s++) {
    const of = add(`service:svc-${s}`, "service", services === 1 ? "shop-api" : `${["billing", "catalogue-search", "auth", "warehouse-routing"][s % 4]}-${s}`, 5 + next(400));
    for (let m = 0; m < modules; m++) code.push(add(`module:svc-${s}/m${m}`, "module", `${long[m % long.length]!} ${m}`, 1 + next(120), { in: of, ...(s === 3 % services && m === 2 && { trouble: { at: times[20]!, says: "Fails" as const, share: 0.175 } }) }));
  }
  for (const caller of ["browsers", "keys", "webhooks", "others"]) { add(`caller:${caller}`, "caller", caller, 40); for (let i = 0; i < Math.min(9, code.length); i++) tie(`caller:${caller}`, code[next(code.length)]!, 1 + next(40)); }
  const stores = ["postgresql", "mysql", "sqlite"].slice(0, databases);
  const rates = Array.from({ length: tables }, () => 1 + next(900));
  // A database says what its tables add up to.
  stores.forEach((of, d) => add(`database:${of}`, "database", ["Postgres", "MySQL", "SQLite"][d]!, rates.reduce((sum, rate, i) => sum + (i % databases === d ? rate : 0), 0), { fact: "31 of 48 connections" }));
  const read = rates.map((rate, i) => add(`table:${stores[i % databases]}/t${i}`, "table", `${["invoice_line_adjustment", "price", "customer_address"][i % 3]}_${i}`, rate, { in: `database:${stores[i % databases]}` }));
  add("cache:redis", "cache", "Redis", 300);
  const hosts = Array.from({ length: providers }, (_, i) => add(`provider:api.partner-${i}.example`, "provider", `Partner ${i}`, next(40), i === 7 ? { trouble: { at: times[30]!, says: "Refuses", share: 0.7 } } : {}));
  const works = Array.from({ length: workers }, (_, i) => add(`worker:jobs/worker-${i}`, "worker", `worker-${i}`, i === 2 ? 0 : 20 + next(60), { in: "service:svc-0", processes: [], ...(i === 2 && { trouble: { at: times[10]!, says: "Silent" as const } }) }));
  if (queues) add("caller:schedules", "caller", "Schedules", 3);
  for (let i = 0; i < queues; i++) {
    const bad = i % 23 === 5;
    const by = i === 5 ? "worker:jobs/worker-2" : hosts[7];
    const queue = add(`queue:q${i}`, "queue", `${["receipts", "warehouse", "partner-sync"][i % 3]}.${["email", "reconcile.nightly", "ship"][i % 3]}.${i}`, next(30), { waiting: bad ? 100 + next(9000) : next(9), oldest: 60_000, noun: "orders", ...(bad && by && { trouble: { at: times[25]!, says: "Blocked" as const, by } }) });
    tie(i % 9 === 0 ? "caller:schedules" : code[next(code.length)]!, queue, 1 + next(20));
    if (works.length) tie(queue, works[next(works.length)]!, 1 + next(20));
    if (hosts.length) through.push({ queue, to: hosts[bad ? 7 : next(hosts.length)]!, calls: 10 });
  }
  for (const from of code) { for (let i = 0; i < 4 && read.length; i++) tie(from, read[next(read.length)]!, 1 + next(300)); if (next(2)) tie(from, "cache:redis", 1 + next(60)); if (next(3) === 0 && hosts.length) tie(from, hosts[next(hosts.length)]!, 1 + next(9)); }
  works.forEach((from, i) => { if (hosts.length) { tie(from, hosts[7 % hosts.length]!, 9, 6); for (let n = 0; n < 4; n++) tie(from, hosts[next(hosts.length)]!, 1 + next(9)); } if (read.length) tie(from, read[i % read.length]!, 5); });
  return { times, step: 60_000, minutes: STEPS, places, ribbons, through, routes: [] };
}
