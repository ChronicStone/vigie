import { z } from "zod";
import { redactText } from "../lib/redact.ts";
import { authDb } from "../state/auth-db.ts";
import { type Audience } from "../state/snapshots.ts";
import { type Drawn, draw } from "../boards/draw.ts";
import type { AskJson } from "../../sdk/json/index.ts";
import { twoOf, withOther } from "../lib/two.ts";
import type { Tile } from "../boards/board.ts";
import { leaves, type Node, type Sheet } from "../boards/sheet.ts";
import { dashboard } from "./dashboards.ts";
import { type Actor, HttpError, scopeOf } from "./http.ts";
import { issueOccurrence, issuePage } from "./issues.ts";
import { metricSeries } from "./metrics.ts";
import { tracePage } from "./trace-page.ts";

/**
 * The pages that can be frozen. Each one reads what its own page reads, on the server: a copy says what the data said,
 * not what a browser claims. To add a page, add it here.
 */
type Asked = { env: string; from: number; to: number };
type Taken<T> = { title: string; content: T; from?: number; to?: number };

const trace = z.object({ kind: z.literal("trace"), id: z.string().min(1).max(200) });
const issue = z.object({ kind: z.literal("issue"), fp: z.string().min(1).max(200) });
const metric = z.object({ name: z.string().max(300), type: z.string().max(20), agg: z.string().max(20), groupBy: z.string().max(200).optional(), filters: z.record(z.string(), z.string().max(500)).optional() });
const chart = z.object({ kind: z.literal("chart"), title: z.string().trim().max(200).optional(), of: z.union([z.object({ metric }), z.object({ dashboard: z.string(), chart: z.string() })]) });
const board = z.object({ kind: z.literal("dashboard"), id: z.string().min(1).max(200) });
export const pageIn = z.discriminatedUnion("kind", [trace, issue, chart, board]);
export type SharedPage = z.infer<typeof pageIn>;

/** What a chart is, without the SQL, the filters and the notes of whoever made it: those stay here. */
const named = (tile: Tile): Tile => ("sql" in tile ? { ...tile, sql: "" } : { ...tile, ask: withOther({ ...bare(tile.ask), by: tile.ask.by, ...twoOf(tile.ask) }, bare) });
const bare = ({ from, measure }: Pick<AskJson, "from" | "measure">) => ({ from, measure: JSON.stringify(measure).includes("$sql") ? "count" as const : measure });
const UNREAD: Drawn = { drawing: { is: "wrong", says: "This could not be read." }, means: {}, mono: false };
/** One that fails says so in its place, as it does on the page, and never with the words of the database. */
async function chartOf(tile: Tile, at: Asked, by: Actor) {
  const drawn = await draw(tile, at, by).catch(() => UNREAD);
  return { tile: named(tile), drawn: drawn.drawing.is === "wrong" ? UNREAD : drawn };
}
export type SharedChart = Awaited<ReturnType<typeof chartOf>>;

const take = {
  async trace({ id }: z.infer<typeof trace>, at: Asked) {
    const content = await tracePage({ id, env: at.env });
    return { title: content.name, content, from: Math.floor(content.from), to: Math.ceil(content.from + content.lasted) };
  },
  async issue({ fp }: z.infer<typeof issue>, at: Asked) {
    const page = await issuePage({ ...at, fp });
    const [latest] = page.latest;
    return { title: page.title, content: { issue: page, occurrence: latest ? await issueOccurrence({ fp, trace: latest.trace, event: latest.event }) : null } };
  },
  async chart({ title, of }: z.infer<typeof chart>, at: Asked, by: Actor) {
    if ("metric" in of) return { title: title || of.metric.name, content: { metric: of.metric, step: scopeOf(at).bucket * 1000, points: await metricSeries({ ...at, ...of.metric }), chart: null } };
    const one = dashboard(of.dashboard).tiles[of.chart];
    if (!one) throw new HttpError(404, "This chart is no longer on its dashboard.");
    return { title: title || one.title, content: { metric: null, step: 0, points: [], chart: await chartOf(one, at, by) } };
  },
  async dashboard({ id }: z.infer<typeof board>, at: Asked, by: Actor) {
    const { title, sheet, tiles } = dashboard(id);
    const ids = sheet.flatMap(({ node }) => leaves(node)).filter((one) => tiles[one]);
    // A copy says where its charts are by number: an id of the board is nobody's business, and it may look like a phone number.
    const numbered = (node: Node): Node => (typeof node === "string" ? `c${ids.indexOf(node)}` : { ...node, kids: node.kids.map((kid) => ({ ...kid, node: numbered(kid.node) })) });
    const still: Sheet = sheet.map(({ h, node }, i) => ({ id: `b${i}`, h, node: node && numbered(node) }));
    const charts = await Promise.all(ids.map(async (one, i) => { const { tile, drawn } = await chartOf(tiles[one]!, at, by); return { tile: { ...tile, id: `c${i}` }, drawn }; }));
    return { title, content: { sheet: still, charts } };
  },
};
type Kind = keyof typeof take;
type ContentOf<K extends Kind> = Awaited<ReturnType<(typeof take)[K]>>["content"];
export type Shared = { [K in Kind]: { kind: K; content: ContentOf<K> } }[Kind];

export const takePage = (page: SharedPage, at: Asked, by: Actor): Promise<Taken<unknown>> => (take[page.kind] as (page: SharedPage, at: Asked, by: Actor) => Promise<Taken<unknown>>)(page, at, by);

/** Our own people on an issue's page: who has it, who wrote a note. */
const COLLEAGUE = new Set(["assignee", "who", "by", "created_by"]);
/** What only helps someone who works on it: lines of the code, and the ticket. */
const INSIDE = new Set(["source", "ticket"]);

/** What the team wrote on it, or Vigie for them: the address of the ticket, the repository, why it can wait. It stays with the team. */
const unwritten = ({ content: { issue, occurrence }, ...taken }: Taken<ContentOf<"issue">>): Taken<ContentOf<"issue">> => ({
  ...taken,
  content: { occurrence, issue: { ...issue, timeline: issue.timeline.map(({ note: _, ...moment }) => moment), verdict: issue.verdict && { ...issue.verdict, note: "" }, muted: issue.muted && { ...issue.muted, reason: "" } } },
});

const nobody = () => {};
/** Under this a name is a word too: "Al", "Bo". */
const SHORTEST = 4;
/** Our own people by name: those who have an account, and whoever the page says has it or did something to it. The longest first, so that no part of one is left. */
function colleaguesIn(content: unknown): string[] {
  const names = new Set(authDb.query<{ name: string }, []>("SELECT name FROM user").all().map(({ name }) => name));
  const look = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    for (const [key, held] of Object.entries(value)) if (COLLEAGUE.has(key) && typeof held === "string") names.add(held); else look(held);
  };
  look(content);
  return [...names].filter((name) => name.trim().length >= SHORTEST).toSorted((a, b) => b.length - a.length);
}
/**
 * People in the telemetry are aliases already: the page was read that way. What is left are the names of colleagues, also
 * in the middle of a line ("Assigned to Tom Vidal"), and what someone typed inside a message, where an address is masked again in case it came in before the rule that masks it.
 */
export function withoutPeople(content: Taken<unknown>, kind: Kind, audience: Audience): Taken<unknown> {
  const names = kind === "issue" ? colleaguesIn(content) : [];
  const seen = (value: unknown): unknown => {
    if (typeof value === "string") return redactText(names.reduce((text, name) => text.replaceAll(name, "a colleague"), value), undefined, nobody);
    if (Array.isArray(value)) return value.map(seen);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, held]) => [key, kind !== "issue" ? seen(held) : COLLEAGUE.has(key) && typeof held === "string" ? "A colleague" : audience === "anyone" && INSIDE.has(key) ? null : seen(held)]));
  };
  return seen(kind === "issue" && audience === "anyone" ? unwritten(content as Taken<ContentOf<"issue">>) : content) as Taken<unknown>;
}
