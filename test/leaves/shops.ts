import { type Ask, type Way } from "./run.ts";
import { asks as wide } from "./wide.ts";

const asksOf = (of: string, ...what: string[]): Ask[] => [
  ...what.map((one) => ({ of, path: `/does/${one}` })),
  { of, path: "/nowhere?token=s3cret&page=2" },
  { of, path: "/quiet" },
  { of, path: "/does/said", from: "unsampled" },
  { of, path: "/does/said", from: "nobody" },
];
const node = ["node", "--import", "@vigiejs/sdk/register", "shop.mjs"];
const adonis = [
  ...asksOf("adonis", "read", "pool", "said", "refused", "broken", "stream"),
  { of: "adonis", path: "/does/said", as: "/does/said, signed in", how: { headers: { cookie: "session=ann" } } },
  { of: "adonis", path: "/does/said", as: "a question", how: { method: "OPTIONS" } },
  { of: "adonis", path: "/health" },
  { of: "adonis", path: "/cup.svg" },
];

/** Named by what is compiled and not installed: the other databases of knex, and what is loaded only where it is installed. */
const LEFT_OUT = ["pino-pretty", "pg-query-stream", "oracledb", "tedious", "mysql", "mysql2", "sqlite3", "better-sqlite3"];

/** Each way to run a shop, by the name of what is written down of it. `folder`: the shop. */
export const SHOPS: Record<string, Way & { folder: string }> = {
  node: { folder: "wide", command: node, asks: wide },
  bun: { folder: "wide", command: [process.execPath, "--preload", "@vigiejs/sdk/register", "shop.mjs"], asks: wide },
  env: { folder: "wide", command: node, asks: wide.slice(0, 11), env: { OTEL_RESOURCE_ATTRIBUTES: "team=cups,service.namespace=shop", OTEL_PROPAGATORS: "b3multi,tracecontext,baggage", OTEL_NODE_DISABLED_INSTRUMENTATIONS: "graphql,ioredis", OTEL_SPAN_ATTRIBUTE_VALUE_LENGTH_LIMIT: "12", OTEL_SPAN_ATTRIBUTE_COUNT_LIMIT: "6", OTEL_SERVICE_NAME: "cups" } },
  few: { folder: "wide", command: node, asks: wide.filter(({ path }) => /said|sql|calls/.test(path)), env: { OTEL_TRACES_SAMPLER: "parentbased_always_off" } },
  nest: { folder: "nest", command: ["node", "shop.mjs"], asks: asksOf("nest", "read", "said", "ship", "missing", "wrong", "broken") },
  adonis: { folder: "adonis", command: ["node", "shop.mjs"], asks: adonis },
  "adonis, pg": { folder: "adonis", command: ["node", "shop.mjs"], asks: adonis.slice(0, 5), env: { FOLLOWS_PG: "1" } },
  // One file, as an app that is compiled ships.
  "adonis, compiled": { folder: "adonis", command: ["sh", "-c", `${process.execPath} build --compile ${LEFT_OUT.map((one) => `--external '${one}'`).join(" ")} --outfile shop shop.mjs > /dev/null && exec ./shop`], asks: adonis },
  "adonis, bun": { folder: "adonis", command: [process.execPath, "shop.mjs"], asks: adonis },
};
