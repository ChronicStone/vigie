import { z } from "zod";
import { badJson, blockJson, changing, channels, clockJson, code, duration, enough, entityJson, facts, filterJson, id, isTwo, key, measureJson, oneOf, problem, projectJson, quietJson, said, screensJson, strict, text, word } from "./schemas.ts";

/** What an app says of itself: when it starts, and with `vigie apply`. The same shapes as `sdk/json/app.ts`, or this does not compile. */
const words = { label: text.optional(), description: z.string().optional(), good: word(["up", "down"]).optional() };
const icon = word(["service", "worker", "release", "queue", "run", "database", "cache", "module", "class", "browser", "provider", "person", "clock", "alert", "message", "file", "issue", "home", "bell", "logs", "traces", "chart", "boards", "steps", "settings", "key", "agent", "lock", "mail", "find", "country", "device"]).optional();
const kept = { ...words, icon, owner: text.optional(), group: text.optional() };
const { good: _good, ...keptNoGood } = kept;
const { good: _, ...wordsOfStep } = { ...words, icon };

const meaning = strict({
  ...words, icon,
  kind: word(["text", "choice", "flag", "money", "ms", "bytes", "percent", "count", "measure"]).optional(),
  unit: z.string().optional(),
  values: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(1_000, "A choice of over 1,000 values is a text.").optional(),
  words: z.record(z.string(), z.union([z.string(), strict(words)])).optional(),
  bad: badJson.optional(),
  times: z.number().positive().optional(),
  personal: z.literal(true).optional(),
  was: text.optional(),
});
const meanings = z.record(z.string().min(1).max(200), meaning);

const about = strict({ ...kept, id: text }).optional();
const told = { ...kept, is: word(["event", "span", "gauge", "counter", "histogram"]), id: text, fields: meanings, client: z.literal(true).optional(), about };
const toldBy = strict({ service: text, release: z.string().optional(), definitions: z.array(strict(told)).max(5_000, "Over 5,000 definitions in one app is more than anyone can read."), around: meanings.optional() });

const looks = { title: said.optional(), columns: facts.optional(), actions: z.array(blockJson).optional(), show: z.array(blockJson).optional() };
const looked = { ...kept, ...looks, notify: channels.optional() };
const which = strict({ key, only: filterJson.optional(), check: strict({ every: duration, status: z.int().optional(), body: z.string().optional(), within: duration.optional(), certificate: z.int().positive().optional() }).optional() });
const otherOn = strict({ on: which, measure: measureJson, where: filterJson.optional() });
const way = { on: which, id: said.optional(), where: filterJson.optional() };
const step = strict({ ...wordsOfStep, name: text, ...way, within: duration.optional(), optional: z.literal(true).optional(), beside: z.literal(true).optional(), or: z.array(strict(way)).min(1).max(10, "Over 10 ways to do one step is a list nobody reads.").optional() });
const steps = z.array(step).min(1, "Name at least one step.").max(20, "Over 20 steps is several flows.");
const ends = z.array(strict({ ...way, as: text })).min(1).max(20, "Over 20 ends is several flows.").optional();
const than = z.union([word(["last hour", "yesterday", "last week", "last release"]), strict({ others: filterJson })]).optional();
const limit = z.union([z.number(), z.literal("usual")]);

const app = strict({
  format: z.literal(1),
  events: z.record(text, strict({ ...told, ...looks, notify: channels.optional() })),
  around: meanings,
  logs: z.record(text, strict({ ...looks, fields: meanings.optional() })).optional(),
  jobs: z.record(text, strict({ ...looked, fields: meanings.optional(), within: duration.optional(), clock: clockJson.optional(), problem: problem.optional() })),
  routes: z.record(text, strict({ ...looked, fields: meanings.optional(), within: duration.optional() })),
  errors: z.record(text, strict({ ...kept, columns: looks.columns, actions: looks.actions, show: looks.show, notify: channels.optional(), why: said.optional(), fix: said.optional(), problem: z.literal(false).optional() })),
  entities: z.record(id, strict({ ...looked, ids: entityJson.shape.ids, link: said.optional(), load: code.optional(), fields: meanings.optional() })),
  actions: z.record(id, strict({ ...keptNoGood, needs: changing, confirm: z.string().optional(), does: oneOf(["post", "code"], [strict({ post: z.string() }), code]), input: meanings.optional(), optional: z.array(text).optional() })),
  alerts: z.record(id, strict({ ...keptNoGood, notify: channels.optional(), on: which, measure: measureJson, where: filterJson.optional(), dividedBy: otherOn.optional(), percent: z.literal(true).optional(), minus: otherOn.optional(), by: z.array(text).optional(), when: oneOf(["above", "below", "keep"], [strict({ above: limit, than }), strict({ below: limit, than }), strict({ keep: z.number().min(0).max(100, "A share is at most 100.") })]), per: word(["request", "job"]).optional(), over: duration, atLeast: enough, for: duration.optional(), quiet: quietJson.optional() }).refine(...isTwo).refine((alert) => !(alert.dividedBy || alert.minus) || !("keep" in alert.when || typeof alert.when.than === "object"), "A metric from two others takes a limit: `above` or `below`, and `than` with a time.")),
  flows: z.record(id, strict({ ...kept, notify: channels.optional(), follow: z.union([word(["visit", "user"]), strict({ entity: id })]).optional(), within: duration.optional(), steps, ends })),
  screens: screensJson,
  components: z.record(text, strict({ script: text })),
  comments: z.record(text, strict({ description: z.string().optional(), fields: z.record(z.string(), z.string()).optional() })),
  project: strict((({ status: _, ...shape }) => shape)(projectJson.shape)).optional(),
});

export { app as appJson, toldBy as toldByJson };
