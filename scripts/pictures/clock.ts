/**
 * Loaded before Vigie by scripts/pictures.ts, so that every picture tells the same hour whatever the day it is taken: the clock starts where
 * PICTURES_FROM says, and with PICTURES_STILL it hardly moves. ClickHouse has a clock of its own, so a query is told the hour too.
 */
const Clock = globalThis.Date;
const began = Clock.now();
const from = Number(process.env.PICTURES_FROM ?? began);
/** Not quite stopped: what waits for a moment to pass would wait for ever. */
const speed = process.env.PICTURES_STILL ? 0.001 : 1;
const now = () => Math.round(from + (Clock.now() - began) * speed);

globalThis.Date = new Proxy(Clock, {
  apply: () => new Clock(now()).toString(),
  construct: (clock, given, made) => Reflect.construct(clock, given.length ? given : [now()], made === globalThis.Date ? clock : made) as Date,
  get: (clock, name) => (name === "now" ? now : Reflect.get(clock, name)),
});

const hour = (sql: string) => {
  // A table that is made keeps the real clock: its columns fill by themselves for as long as it lives.
  if (/^\s*(create|alter|system)\b/i.test(sql)) return sql;
  const second = Math.floor(now() / 1000);
  return sql.replace(/\bnow\(\)/g, `toDateTime(${second})`).replace(/\bnow64\(3\)/g, `fromUnixTimestamp64Milli(${now()})`).replace(/\btoday\(\)/g, `toDate(toDateTime(${second}))`);
};

const ask = globalThis.fetch;
const store = process.env.CLICKHOUSE_URL;
globalThis.fetch = Object.assign(
  (to: Parameters<typeof fetch>[0], options?: Parameters<typeof fetch>[1]) => {
    if (!store || !String(to).startsWith(store)) return ask(to, options);
    const address = new URL(String(to));
    const query = address.searchParams.get("query");
    if (query) address.searchParams.set("query", hour(query));
    return ask(address, { ...options, ...(typeof options?.body === "string" && !query && { body: hour(options.body) }) });
  },
  { preconnect: ask.preconnect },
);

export {};
