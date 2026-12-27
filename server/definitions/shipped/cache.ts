import { cacheCalls, dashboard, panel } from "../../builder/index.ts";
import { type Kit, written } from "./written.ts";

const REDIS = "Timestamp > now() - INTERVAL 1 DAY AND (SpanAttributes['db.system'] IN ('redis', 'valkey', 'memcached') OR SpanAttributes['db.system.name'] IN ('redis', 'valkey', 'memcached'))";
const failed = cacheCalls.where({ outcome: "failed" });
const asked = [
  [panel(cacheCalls.count().by("key").top(12), { title: "Keys asked for most", as: "bars" }), panel(cacheCalls.p95("duration").by("key").top(12), { title: "Slowest keys, slowest 5%", as: "bars" })],
  [panel(cacheCalls.count().by("command").top(8), { title: "Commands", as: "bars" }), panel(failed.count().by("reason").top(8), { title: "Failed, by reason", as: "bars" })],
];

/** Only the reads that say whether they found something. */
const told = cacheCalls.where({ hit: { missing: false } });
const missed = cacheCalls.where({ hit: false });
const withHits = dashboard("cache", [
  [panel(told.share({ hit: true }), { title: "Found in the cache" }), panel(cacheCalls.count(), { title: "Commands" }), panel(cacheCalls.p95("duration"), { title: "Slowest 5%" }), panel(failed.count(), { title: "Failed" })],
  panel(told.share({ hit: true }).over(), { title: "Found in the cache" }),
  panel(missed.count().by("key").top(12), { title: "Keys missed most", as: "bars" }),
  ...asked,
], { title: "Cache" });
const withoutHits = dashboard("cache", [
  [panel(cacheCalls.count(), { title: "Commands" }), panel(cacheCalls.p95("duration"), { title: "Slowest 5%" }), panel(failed.count(), { title: "Failed" })],
  panel(cacheCalls.p95("duration").over(), { title: "Time of a command, slowest 5%", note: "Send cache.hit to see how often a key is found" }),
  ...asked,
], { title: "Cache" });

export const cache: Kit = [
  { shown: written(withHits), found: `SELECT 1 FROM spans WHERE ${REDIS} AND SpanAttributes['cache.hit'] != '' LIMIT 1` },
  { shown: written(withoutHits), found: `SELECT 1 FROM spans WHERE ${REDIS} LIMIT 1` },
];
