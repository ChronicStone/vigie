import type { AskJson, FilterJson } from "../../sdk/json/index.ts";
import { withOther } from "../lib/two.ts";

/**
 * What Vigie records has two names: its key in the catalog, "all:jobs", and the one that questions had before, "tasks".
 * Both are asked in the same way. These say one in the words of the other, for a page that has to find it. Read by the browser too.
 */
const KEYS: Readonly<Record<string, string>> = { requests: "all:requests", tasks: "all:jobs", calls: "all:calls", statements: "all:queries", modelCalls: "all:models", logs: "all:logs" };
const BEFORE = new Map(Object.entries(KEYS).map(([name, key]) => [key, name]));
const FIELDS = new Map([["tasks", [["kind", "job"]]], ["modelCalls", [["wrote", "written"]]]] as [string, [before: string, now: string][]][]);
const METRIC = /^(?:gauge|counter|histogram):/;

type Named = Pick<AskJson, "from" | "where" | "by" | "dividedBy" | "minus"> & { measure?: AskJson["measure"] };
function said<A extends Named>(ask: A, from: string, names: ReadonlyMap<string, string>): A {
  const name = (field: string) => names.get(field) ?? field;
  const { where, by, measure } = ask;
  return {
    ...ask, from,
    ...(where && { where: where.map((one) => ("$sql" in one ? one : (Object.fromEntries(Object.entries(one as FilterJson).map(([field, value]) => [name(field), value])) as FilterJson))) }),
    ...(by && { by: by.map(name) }),
    ...(typeof measure === "object" && { measure: Object.fromEntries(Object.entries(measure).map(([how, field]) => [how, typeof field === "string" ? name(field) : field])) as AskJson["measure"] }),
  };
}

/** By the keys of the catalog. A metric that was only received is `metric:`, whatever its sort. */
export const inKeys = <A extends Named>(ask: A): A => withOther(keysOf(ask), keysOf);
function keysOf<A extends Named>(ask: A): A {
  const key = Object.hasOwn(KEYS, ask.from) ? KEYS[ask.from] : undefined;
  if (key) return said(ask, key, new Map(FIELDS.get(ask.from)));
  return METRIC.test(ask.from) ? { ...ask, from: ask.from.replace(METRIC, "metric:") } : ask;
}
/** By the names that Explore and the pages of V1 use. */
export const asBefore = <A extends Named>(ask: A): A => withOther(beforeOf(ask), beforeOf);
function beforeOf<A extends Named>(ask: A): A {
  const from = BEFORE.get(ask.from);
  if (from) return said(ask, from, new Map(FIELDS.get(from)?.map(([before, now]) => [now, before])));
  return METRIC.test(ask.from) ? { ...ask, from: ask.from.replace(METRIC, "metric:") } : ask;
}
