/** What is asked of the shop in `wide`. */
import { type Ask } from "./run.ts";
const every = ["sql", "knex", "redis", "calls", "graphql", "pools", "said", "logs", "carried", "queue", "fails"].map((what): Ask => ({ of: "express", path: `/does/${what}` }));
const each = ["fastify", "koa", "hono", "bare"].flatMap((of) => ["sql", "fails"].map((what): Ask => ({ of, path: `/does/${what}` })));
export const asks: Ask[] = [
  ...every, ...each,
  { of: "express", path: "/nowhere?token=s3cret&page=2" },
  { of: "fastify", path: "/nowhere" },
  { of: "bare", path: "/late", how: { method: "POST", body: "a cup of tea" } },
  { of: "bare", path: "/refused" },
  { of: "express", path: "/does/said", from: "unsampled" },
  { of: "express", path: "/does/calls", from: "unsampled" },
  { of: "express", path: "/does/said", from: "nobody" },
  { of: "express", path: "/does/carried", as: "carried on", how: { headers: { baggage: "customer=ann,plan=pro", tracestate: "shop=1" } } },
  { of: "bare", path: "/thrown" },
];
