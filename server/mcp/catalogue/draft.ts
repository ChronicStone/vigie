import { asNames } from "../../lib/as-name.ts";
import { z } from "zod";
import type { AskJson } from "../../../sdk/json/index.ts";
import { nowReading } from "../../access/reading.ts";
import { dashboards } from "../../api/dashboards.ts";
import { changeDraft, draftOf } from "../../api/drafts.ts";
import type { Actor } from "../../api/http.ts";
import { expanded, saveMetric } from "../../api/made-metrics.ts";
import { metricsHere } from "../../boards/catalog.ts";
import { inKeys } from "../../boards/names.ts";
import { type AskTile, type Look, newId, type Tile } from "../../boards/board.ts";
import { leaves, type Target } from "../../boards/sheet.ts";
import { type Change, type Doc, type Op, play, type Step } from "../../boards/steps.ts";
import { check } from "../../contract/check.ts";
import { closest } from "../../contract/suggest.ts";
import { answer } from "../../query/index.ts";
import { isKnown } from "../../query/vocabulary.ts";
import { chartAsRows } from "../charts.ts";
import { mayHere, noSuch } from "../place.ts";
import { refuse } from "../refuse.ts";
import { scopeIn } from "../search.ts";
import { type Call, tool } from "../tool.ts";
import { vocabulary } from "../vocabulary.ts";

const LOOKS = ["lines", "bars", "area", "top", "table", "spread"] as const;
const text = z.string().trim().min(1).max(200);
const why = z.string().trim().min(1).max(500).describe("Why, in a few words. The person reads it beside the chart.");
const ask = z.looseObject({}).describe('As in query: {"from": "requests", "measure": {"p95": "duration"}, "by": ["route"], "top": 5}. No over: the chart picks it.');
const shape = { ask: ask.optional(), sql: z.string().max(20_000).optional().describe("Instead of ask, with the right to write SQL."), as: z.enum(LOOKS).optional().describe("Default: lines, or top when it is split."), limit: z.number().positive().nullable().optional().describe("The line not to cross."), against: z.enum(["day", "week"]).nullable().optional() };
const where = { beside: text.optional().describe("The title or the id of a chart."), side: z.enum(["left", "right", "top", "bottom"]).default("right"), under: text.optional().describe("In a row of its own, under that chart.") };
const step = z.strictObject({
  add: z.strictObject({ title: text, ...shape }).optional(),
  change: z.strictObject({ chart: text, title: text.optional(), ...shape }).optional(),
  move: z.strictObject({ chart: text }).optional(),
  remove: z.strictObject({ chart: text }).optional(),
  ...where,
  why,
  evenIfEmpty: z.boolean().optional().describe("Add it even when it has no data now."),
});
type Asked = z.output<typeof step>;

/** Three in a row, unless somebody says where. */
const IN_ROW = 3;

export const draftTool = tool({
  name: "dashboards.draft",
  about: "Add, change, move or remove charts of a dashboard, or begin a new one with title. The person sees each step on screen as it is taken, can take it back, and is the one who saves. Gives the numbers of each chart: read them. A chart without data is not added.",
  needs: "dashboards:write",
  changes: true,
  input: z.strictObject({ dashboard: z.string().min(1).max(60).optional().describe("Its id. Left out: a new one."), title: text.optional().describe("Of a new dashboard."), steps: z.array(step).min(1).max(40) }),
  async run({ dashboard: which, title, steps }, call) {
    const { actor } = call;
    if (!which && !title) refuse("A new dashboard needs a title.", "Give title, or the id of a dashboard in dashboard.");
    if (which && dashboards().find(({ id }) => id === which)?.source === "code") refuse(`The dashboard "${which}" is written in code.`, "Begin a new one with title.");
    const id = which ?? newId();
    const draft = which ? (draftOf(which, actor) ?? noSuch("dashboard", which, dashboards().map((each) => each.id))) : null;
    let doc: Doc = draft ? play(JSON.parse(draft.doc) as Doc, draft.steps).doc : { title: title!, sheet: [], tiles: {} };
    const taken: Step[] = [];
    const said: Record<string, unknown>[] = [];
    const nothing: Record<string, unknown>[] = [];
    let row: string[] = [];
    // All of it, or none: half a dashboard would have to be cleaned up by somebody.
    for (const [i, one] of steps.entries()) {
      const at = `steps[${i}]`;
      if ([one.add, one.change, one.move, one.remove].filter(Boolean).length !== 1) refuse(`${at}: one of add, change, move or remove.`, "Give each its own step.");
      const place = placeOf(one, doc, at, row);
      const taking = (op: Op) => {
        const next = play(doc, [{ id: "one", at: 0, op }]);
        if (next.lost.length) refuse(`${at}: there is no such place any more.`, "Read the dashboard again with draft: true.");
        doc = next.doc;
        taken.push({ id: newId(), at: Date.now(), op, agent: nameOf(actor), why: one.why });
      };
      if (one.add) {
        const tile = await tileOf(one.add, { id: newId(), title: one.add.title }, `${at}.add`, call);
        const told = await figures(tile, call);
        if ("nothing" in told && !one.evenIfEmpty) { nothing.push({ title: tile.title, nothing: told.nothing, ...(await near(tile, call)) }); continue; }
        taking({ do: "add", all: [{ tiles: [tile], at: place ?? { under: doc.sheet.at(-1)?.id ?? null }, band: `band-${newId()}` }] });
        row = place && !("beside" in place && row.length && place.beside[0] === row.at(-1)) ? [] : row.length < IN_ROW ? [...row, tile.id] : [tile.id];
        said.push({ id: tile.id, ...told });
      } else if (one.change) {
        const was = chartOf(one.change.chart, doc, `${at}.change.chart`);
        const next = await tileOf(one.change, was, `${at}.change`, call);
        const to = Object.fromEntries(Object.entries({ title: next.title, as: next.as, ...("ask" in next ? { ask: next.ask, limit: next.limit ?? null, against: next.against ?? null } : { sql: next.sql }) }).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify((was as Record<string, unknown>)[name] ?? null))) as Change;
        if (Object.keys(to).length) taking({ do: "set", id: was.id, to });
        said.push({ id: was.id, ...(await figures(next, call)) });
      } else if (one.move) {
        const { id: chart } = chartOf(one.move.chart, doc, `${at}.move.chart`);
        if (!place) refuse(`${at}: say where it goes.`, "Give beside or under.");
        taking({ do: "move", ids: [chart], at: place!, band: `band-${newId()}` });
      } else taking({ do: "remove", ids: [chartOf(one.remove!.chart, doc, `${at}.remove.chart`).id] });
    }
    if (taken.length) changeDraft({ id, put: taken, ...(!which && { name: title }) }, actor);
    return {
      data: { ...(taken.length && { draft: `/dashboards/${id}?edit=true`, dashboard: id }), charts: said, ...(nothing.length && { notAdded: nothing }) },
      notes: [taken.length ? "Not saved: the person sees it as a draft, and saves it." : "Nothing was changed."],
    };
  },
});

/** One number with a name, for every chart, question and person from then on. */
export const metricTool = tool({
  name: "metrics.save",
  about: "Give a question a name, so that it is a metric like any other: in Explore, on dashboards and in query, as from. Try it with query first.",
  needs: "dashboards:write",
  input: z.strictObject({ label: text.max(100).describe('Two or three words: "Slow checkouts".'), description: z.string().trim().max(300).optional().describe("One line: what is counted, and when."), ask: ask.describe('One number: {"from": "requests", "where": [{"route": "/checkout"}], "measure": {"p95": "duration"}}, or two of them with dividedBy or minus. No by, no over.') }),
  change: ({ label, description, ask: given }) => ({ says: `Make the metric "${label}"`, items: [...(description ? [description] : []), JSON.stringify(given)] }),
  async run({ label, description, ask: given }, call) {
    const tile = await tileOf({ ask: given }, { id: "metric", title: label }, "metrics.save", call);
    const { id } = saveMetric({ label, description, ask: "ask" in tile ? tile.ask : undefined }, call.actor);
    const { value, nothing: none } = await figures({ ...tile, as: "number" }, call);
    return { data: { says: "Made", from: id, ...(none ? { nothing: none } : { value }) } };
  },
});

/** Its own name when it signed in with one. */
const nameOf = ({ name, access: { principal } }: Actor) => (principal.type === "agent" || principal.type === "service" ? name : "Agent");

/** A chart by its title or its id. */
function chartOf(name: string, { tiles }: Doc, at: string): Tile {
  const all = Object.values(tiles);
  const said = (word: string) => word.toLowerCase();
  const found = tiles[name] ? [tiles[name]] : all.filter((tile) => said(tile.title) === said(name));
  if (found.length === 1) return found[0]!;
  if (found.length) return refuse(`${at}: ${found.length} charts are called "${name}".`, `Use an id: ${found.map(({ id }) => id).join(", ")}.`);
  const near_ = closest(name, all.map(({ title }) => title));
  return refuse(`${at}: there is no chart "${name}".`, near_ ? `Did you mean "${near_}"?` : `They are: ${asNames(all.slice(0, 20).map(({ title }) => title)) || "none yet"}.`);
}

/** null: nobody said, and it begins a row. */
function placeOf({ beside, side, under, add }: Asked, doc: Doc, at: string, row: readonly string[]): Target | null {
  if (beside !== undefined) return { beside: [chartOf(beside, doc, `${at}.beside`).id], side };
  if (under !== undefined) { const { id } = chartOf(under, doc, `${at}.under`); return { under: doc.sheet.find(({ node }) => leaves(node).includes(id))!.id }; }
  return add && row.length > 0 && row.length < IN_ROW ? { beside: [row.at(-1)!], side: "right" } : null;
}

type Given = Pick<z.output<NonNullable<ReturnType<typeof step.shape.add.unwrap>>>, "ask" | "sql" | "as" | "limit" | "against"> & { title?: string };
/** The chart as it is asked, once its question makes sense. */
async function tileOf({ ask: given, sql, as, limit, against, title }: Given, was: { id: string; title: string } | Tile, at: string, call: Call): Promise<Tile> {
  const base = { id: was.id, title: title ?? was.title };
  const look = "as" in was ? was.as : undefined;
  if (given && sql) refuse(`${at}: ask or sql, not both.`);
  if (sql) {
    if (!mayHere(call.actor.access, "sql:run", { project: call.project, environment: call.environment })) refuse(`${at}.sql: you may not write SQL here.`, "Ask the same with ask.");
    return { ...base, as: as ?? look ?? "lines", sql };
  }
  if (!given) {
    if (!("as" in was)) return refuse(`${at}: say what it shows.`, 'For example "ask": {"from": "requests", "measure": "count"}.');
    if ("sql" in was) return { ...was, ...base, as: as ?? was.as };
    return cleaned({ ...was, ...base, as: as ?? was.as, limit: limit === undefined ? was.limit : (limit ?? undefined), against: against === undefined ? was.against : (against ?? undefined) });
  }
  if ("$sql" in given || JSON.stringify(given).includes('"$sql"')) refuse(`${at}.ask takes no SQL.`, "Use sql instead of ask.");
  const checked = check.query(given);
  if (!checked.ok) { const { at: key, says, fix } = checked.problems[0]!; return refuse(`${at}.ask${key ? `.${key}` : ""}: ${says}`, fix); }
  const asked = checked.value;
  if (!("measure" in asked)) return refuse(`${at}.ask: a chart measures something.`, 'Add "measure": "count", or {"p95": "duration"}.');
  const { over: _, ...ask_ } = asked;
  // Asked once as it is, for what is wrong with it to be said with its place.
  const whole = expanded(ask_);
  if (isKnown(vocabulary(), whole.from) || !whole.from.startsWith("metric:")) await tried(whole, `${at}.ask`, call);
  const split = Boolean(ask_.by?.length);
  const had = "ask" in was ? was : undefined;
  return cleaned({ ...base, as: as ?? (had ? stays(had.as, split) : split ? "top" : "lines"), ask: ask_, limit: limit === undefined ? had?.limit : (limit ?? undefined), against: against === undefined ? had?.against : (against ?? undefined) });
}
/** The same drawing, unless it says nothing of the new question. */
const stays = (as: Look, split: boolean): Look => ((as === "top" || as === "table") !== split && as !== "lines" && as !== "number" && as !== "bars" && as !== "area" ? "lines" : as);
const cleaned = (tile: AskTile): AskTile => JSON.parse(JSON.stringify(tile)) as AskTile;

async function tried(asked: AskJson, at: string, { actor: { access }, project, environment, from, to, now }: Call) {
  const people = mayHere(access, "personal-data:read", { project, environment });
  const found = await answer({ ...asked, top: 1 }, { vocabulary: vocabulary(), environment, time: { from: Math.max(from, to - 60_000), to, now }, reads: nowReading(), sees: people ? { people: "shown", sql: false } : { people: () => "", sql: false } });
  if (found.state === "failed") refuse(`${at}${found.problem.at ? `.${found.problem.at}` : ""}: ${found.problem.says}`, found.problem.fix);
}

/** What it draws now, short: an agent that reads "ok" learns nothing of its own chart. */
async function figures(tile: Tile, call: Call): Promise<Record<string, unknown>> {
  const { sql: _, ...told } = await chartAsRows(tile, scopeIn(call), call.actor) as Record<string, unknown>;
  if ("problem" in told) refuse(`"${tile.title}": ${String(told.problem)}`);
  if (tile.as !== "lines" && tile.as !== "bars" && tile.as !== "area") return told;
  // Of a trend: where each line stands and its highest.
  const rows = (told.rows ?? []) as Record<string, number | string | null>[];
  const names = [...new Set(rows.flatMap((one) => Object.keys(one)))].filter((name) => name !== "at");
  const of = (name: string) => rows.map((one) => one[name]).filter((value): value is number => typeof value === "number");
  const { rows: _rows, ...rest } = told;
  return { ...rest, ...(rows.length && { points: rows.length, lines: Object.fromEntries(names.map((name) => { const values = of(name); return [name, values.length ? { now: values.at(-1), highest: Math.max(...values), lowest: Math.min(...values) } : null]; })) }) };
}
/** What was probably meant, when what is asked was never sent. */
async function near(tile: Tile, call: Call) {
  if ("sql" in tile) return {};
  const { from } = inKeys(tile.ask);
  const all = (await metricsHere(scopeIn(call), call.actor)).metrics.map(({ key }) => key);
  if (all.includes(from)) return {};
  const other = closest(from, all);
  return { from, ...(other && { near: other }) };
}
