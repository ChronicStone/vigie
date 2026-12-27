import { z } from "zod";
import { type Answer, type QueryJson } from "../../../sdk/json/index.ts";
import { identity } from "../../access/personal.ts";
import { nowReading } from "../../access/reading.ts";
import { expanded } from "../../api/made-metrics.ts";
import { check } from "../../contract/check.ts";
import { catalog } from "../../api/catalog.ts";
import { closest } from "../../contract/suggest.ts";
import { answer } from "../../query/index.ts";
import { heardOf, vocabulary } from "../vocabulary.ts";
import { nothing } from "../heard.ts";
import { iso } from "../period.ts";
import { environmentSaid, mayHere } from "../place.ts";
import { refuse } from "../refuse.ts";
import { type Call, type Result, tool } from "../tool.ts";

const EXAMPLE = '{"from": "requests", "where": [{"status": {"atLeast": 500}}], "measure": "count", "by": ["route"]}';

export const queryTool = tool({
  name: "query",
  about: `Counts, sums, shares, percentiles and trends of what the app sent, without SQL. query is for example ${EXAMPLE}. Add "over": "1h" for a trend, or "rows": ["at", "route"] instead of measure for the events. Call describe for the names.`,
  input: z.strictObject({
    query: z.union([z.looseObject({}), z.string()]).describe("from, where, then measure (count, or {avg|sum|min|max|p50|p95|p99|uniq: field}, or {share: filter}), by, over, top. Or rows and limit. A / B or A - B: add dividedBy or minus, {from, where, measure}, with percent: true to read a division as a percentage."),
  }),
  async run({ query }, call) {
    const asked = parsed(query);
    if ("$sql" in asked) refuse("query takes no SQL.", "Use the sql tool.");
    const checked = check.query("measure" in asked ? expanded(asked as never) : asked);
    if (!checked.ok) return wrong(checked.problems[0]!);
    const people = mayHere(call.actor.access, "personal-data:read", { project: call.project, environment: call.environment });
    const found = await answer(checked.value, {
      vocabulary: vocabulary(),
      environment: call.environment,
      time: { from: call.from, to: call.to, now: call.now },
      reads: nowReading(),
      sees: people ? { people: "shown", sql: false } : { people: (id) => identity("person", id, call.environment), sql: false },
    });
    const doubt = "from" in checked.value && isEmpty(found) ? await unheard(checked.value.from, call) : [];
    const said = await shown(found, checked.value, call);
    return doubt.length ? { ...said, notes: [...doubt, ...(said.notes ?? [])] } : said;
  },
});

const isEmpty = (found: Answer) => found.state === "no data" || (found.state === "measured" && found.data.shape === "one" && !found.data.of);
/** None of something nobody ever sent reads as a measure, when it may only be a name with a letter wrong. */
async function unheard(key: string, call: Call): Promise<string[]> {
  const { environment } = call;
  if (!key.includes(":") || Object.hasOwn(vocabulary().signals, key) || (await catalog(environment, { keys: [key] })).total) return [];
  const kind = key.slice(0, key.indexOf(":") + 1);
  const near = closest(key.slice(kind.length), (await catalog(environment, { limit: 10_000 })).things.flatMap((one) => (one.key.startsWith(kind) ? [one.id] : [])));
  return [`Vigie has not heard of "${key}" in ${environmentSaid(call)}, so this does not say there were none. ${near ? `Did you mean "${kind}${near}"?` : "describe with words finds what there is."}`];
}

function parsed(query: unknown): Record<string, unknown> {
  if (typeof query !== "string") return query as Record<string, unknown>;
  try {
    return JSON.parse(query) as Record<string, unknown>;
  } catch {
    return refuse("query is not JSON.", `For example: ${EXAMPLE}`);
  }
}

const wrong = ({ at, says, fix }: { at: string; says: string; fix?: string }): never => refuse(`${at ? `${at}: ` : ""}${says}`, fix ?? `For example: ${EXAMPLE}`);

async function shown(found: Answer, query: QueryJson, call: Call): Promise<Result> {
  if (found.state === "failed") return wrong(found.problem);
  const from = "from" in query ? query.from : "logs";
  if (found.state === "no data") {
    if (found.because === "silent") return { data: null, nothing: await nothing(heardOf(from), call) };
    if (found.because === "nothing matched") return { data: null, nothing: { because: "none", says: `Nothing matched, so there is nothing to measure. Vigie was receiving ${heardOf(from)}.` } };
    if (found.because === "nothing to divide by") return { data: null, nothing: { because: "none", says: "There is nothing to divide by in this period, so there is no number. It is not a zero." } };
    return { data: null, nothing: { because: "not collected", says: "Events matched, and none of them carries the field that was measured." } };
  }
  const { data } = found;
  switch (data.shape) {
    case "one":
      return { data: { value: data.value, measuredOn: data.of } };
    case "groups":
      return { data: data.groups.map(({ by, value, of }) => ({ ...by, value, measuredOn: of })), notes: data.more ? ["There are more groups. Raise top to see them."] : undefined };
    case "time":
      return {
        data: data.series.map(({ by, points }) => ({ ...by, points: points.map(({ at, value, open }) => ({ at: iso(at), value, ...(open && { notOver: true }) })) })),
        understood: `One point every ${data.step / 1000} s.`,
        notes: data.more ? ["There are more series. Raise top to see them."] : undefined,
      };
    case "rows":
      return { data: data.rows, notes: data.more ? ["There are more events. Raise limit, or add a filter."] : undefined };
  }
}
