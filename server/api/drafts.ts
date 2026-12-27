import type { Doer } from "../access/types.ts";
import { config } from "../config.ts";
import type { Board } from "../boards/board.ts";
import { changesOf, counted, type Doc, merged, play, type Step } from "../boards/steps.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { readDefinition } from "../boards/board.ts";
import { admitSql, saveDashboard } from "./dashboards.ts";
import { visit } from "../access/door.ts";
import { type Actor, HttpError } from "./http.ts";
import { toChange, toCreate } from "./place.ts";

/**
 * What is not saved yet. It belongs to one person, and the agents that work for them write in it. The steps are played on
 * the last version, whoever saved it, so a dashboard is never locked and never overwritten.
 */
type Kept = { dashboard_id: string; project_id: string; owner: string; base: number; name: string; at: number; steps: string };
type Saved = { id: string; project_id: string; name: string; definition: string; version: number };

/** An agent that signed in with a key of the server works for nobody in particular: what it drafts is there for whoever edits. */
const ANYONE = "*";
export function ownerOf({ principal }: Doer["access"]): string {
  switch (principal.type) {
    case "local": return "local";
    // On a laptop there is one person, whatever key an agent has.
    case "service": return config.mode === "local" ? "local" : ANYONE;
    default: return principal.userId;
  }
}

const MOST_STEPS = 2_000;
const docOf = ({ name, definition }: Pick<Saved, "name" | "definition">): Doc => { const { sheet, tiles, period, phone } = readDefinition(definition); return { title: name, sheet, tiles, ...(period && { period }), ...(phone && { phone }) }; };
const savedOf = (id: string) => readable().query<Saved, [string]>("SELECT id, project_id, name, definition, version FROM dashboards WHERE id = ?").get(id);
const keptOf = (id: string, owner: string) => readable().query<Kept, [string, string]>("SELECT * FROM dashboard_draft WHERE dashboard_id = ? AND owner IN (?, '*') ORDER BY owner DESC").all(id, owner);
/** One list has its own order. Two are put together by the hour. */
const stepsOf = (kept: readonly Kept[]) => { const all = kept.map(({ steps }) => JSON.parse(steps) as Step[]); return all.length < 2 ? (all[0] ?? []) : all.flat().toSorted((a, b) => a.at - b.at); };

export type Draft = {
  /** The last version, as JSON, and its number. 0: it was never saved. */
  doc: string;
  version: number;
  steps: Step[];
  /** Who saved it since this draft was begun. */
  since: { version: number; by: string; at: number }[];
};
/** null: neither saved nor in the hands of this person. */
export function draftOf(id: string, by: Actor): Draft | null {
  const saved = savedOf(id);
  const kept = keptOf(id, ownerOf(by.access));
  if (!saved && !kept.length) return null;
  const base = Math.min(...kept.map((one) => one.base), saved?.version ?? 0);
  return {
    doc: JSON.stringify(saved ? docOf(saved) : { title: kept[0]!.name, sheet: [], tiles: {} } satisfies Doc),
    version: saved?.version ?? 0,
    steps: stepsOf(kept),
    since: saved && base < saved.version ? readable().query<Draft["since"][number], [string, number]>("SELECT version, by, at FROM dashboard_version WHERE dashboard_id = ? AND version > ? ORDER BY version DESC").all(id, base) : [],
  };
}
export const hasDraft = (id: string, by: Actor) => keptOf(id, ownerOf(by.access)).length > 0;
/** Those that exist only as a draft, for the list. */
export const unsaved = (by: Actor) => readable().query<{ id: string; name: string; steps: string }, [string]>("SELECT dashboard_id AS id, name, steps FROM dashboard_draft WHERE base = 0 AND owner IN (?, '*') AND dashboard_id NOT IN (SELECT id FROM dashboards)").all(ownerOf(by.access)).map(({ id, name, steps }) => { const { doc } = play({ title: name, sheet: [], tiles: {} }, JSON.parse(steps) as Step[]); return { id, title: name, board: { sheet: doc.sheet, tiles: doc.tiles } satisfies Board }; });

const write = db.query("INSERT INTO dashboard_draft (dashboard_id, project_id, owner, base, name, at, steps) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(dashboard_id, owner) DO UPDATE SET at = excluded.at, steps = excluded.steps, name = excluded.name");
const taken = db.query<{ one: 1 }, [string, string, string]>("SELECT 1 AS one FROM dashboards WHERE id = ? UNION SELECT 1 FROM dashboard_draft WHERE dashboard_id = ? AND owner IN (?, '*')");
const drop = db.query("DELETE FROM dashboard_draft WHERE dashboard_id = ? AND owner = ?");

/** `put`: steps that are new, or not as they were. `gone`: those that are no more. `name`: of a dashboard nobody saved yet. */
export type Drafting = { id: string; put?: Step[]; gone?: string[]; name?: string };
export function changeDraft(input: Drafting, by: Actor): Draft {
  db.transaction(() => keep(input, by))();
  // Read once it is written: what a person may see is read through a connection of its own.
  return draftOf(input.id, by) ?? { doc: "", version: 0, steps: [], since: [] };
}
function keep({ id, put = [], gone = [], name }: Drafting, by: Actor) {
  const saved = savedOf(id);
  const project = saved ? toChange<Saved>(by, "dashboards:write", "dashboards", id).project_id : toCreate(by, "dashboards:write", "dashboards");
  const owner = ownerOf(by.access);
  const kept = keptOf(id, owner);
  if (!saved && !kept.length && !name?.trim()) throw new HttpError(404, "This dashboard does not exist.");
  // One of another project is not seen, and is not written over.
  if (!saved && !kept.length && taken.get(id, id, owner)) throw new HttpError(409, "Another dashboard has this id.");
  const theirs = new Set(kept.filter((one) => one.owner !== owner).flatMap((one) => (JSON.parse(one.steps) as Step[]).map((step) => step.id)));
  for (const [whose, isTheirs] of [[owner, false], [ANYONE, true]] as const) {
    if (isTheirs && !theirs.size) continue;
    const had = kept.find((one) => one.owner === whose);
    const steps = merged(had ? (JSON.parse(had.steps) as Step[]) : [], { put: put.filter((step) => theirs.has(step.id) === isTheirs), gone });
    if (steps.length > MOST_STEPS) throw new HttpError(400, "This draft has too many steps. Save it first.");
    if (steps.length || (!saved && !isTheirs)) write.run(id, project, whose, had?.base ?? saved?.version ?? 0, name?.trim() || had?.name || saved?.name || "", Date.now(), JSON.stringify(steps));
    else drop.run(id, whose);
  }
}

/** Theirs, and what an agent wrote for anyone: only where they may edit. */
export function dropDraft(id: string, by: Actor) {
  for (const { owner, project_id } of keptOf(id, ownerOf(by.access))) {
    visit(by.access, "dashboards:write", project_id);
    drop.run(id, owner);
  }
  return { ok: true };
}

/** A step of someone who saves after someone else: the chart, or the place, is not there any more. */
export type Published = { id: string; version: number } | { /** Nothing is saved: these steps have nothing to change now, and whoever made them has not seen it. */ lost: string[] };
/** `seen`: the version that was on screen. Saved on a later one, the draft is played on it, and nobody's work is lost in silence. */
export const saveDraft = ({ id, seen, period }: { id: string; seen: number; period?: Doc["period"] }, by: Actor): Published => db.transaction((): Published => {
  const draft = draftOf(id, by);
  if (!draft) throw new HttpError(404, "This dashboard does not exist.");
  const from = JSON.parse(draft.doc) as Doc;
  const { doc, lost } = play(from, draft.steps);
  if (lost.length && seen < draft.version) return { lost: lost.map((step) => step.id) };
  // What an agent wrote is saved by a person, who needs the right to.
  admitSql(by, changesOf(from, doc).flatMap(({ now }) => (now ? [now] : [])), from);
  const agents = [...new Set(counted(draft.steps).flatMap(({ agent }) => (agent ? [agent] : [])))];
  const made = saveDashboard({ id, title: doc.title, board: { sheet: doc.sheet, tiles: doc.tiles }, phone: doc.phone ?? null, period: period ?? doc.period, agents, isNew: draft.version === 0 }, by);
  dropDraft(id, by);
  return { id, version: made.version };
})();

// ── Versions ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Version = { version: number; at: number; by: string; agents: string[]; title: string; added: number; changed: number; removed: number; renamed: boolean; /** Only their places. */ moved: boolean };
type Row = Omit<Version, "agents" | "title" | "added" | "changed" | "removed" | "renamed" | "moved"> & { agents: string; name: string; definition: string };
const rowsOf = (id: string) => readable().query<Row, [string]>("SELECT version, at, by, agents, name, definition FROM dashboard_version WHERE dashboard_id = ? ORDER BY version DESC").all(id);

export function versionsOf(id: string): Version[] {
  const rows = rowsOf(id).map((row) => ({ ...row, doc: docOf(row) }));
  return rows.map(({ version, at, by, agents, name, doc }, i) => {
    const before = rows[i + 1]?.doc ?? { title: name, sheet: [], tiles: {} };
    const changes = changesOf(before, doc);
    return { version, at, by, agents: JSON.parse(agents) as string[], title: name, added: changes.filter(({ was }) => !was).length, removed: changes.filter(({ now }) => !now).length, changed: changes.filter(({ was, now }) => was && now).length, renamed: before.title !== name, moved: changes.length === 0 && JSON.stringify(before.sheet) !== JSON.stringify(doc.sheet) };
  });
}
/** One version, and which of its charts are not as they were before it. */
export function versionOf(id: string, version: number) {
  const rows = rowsOf(id);
  const at = rows.findIndex((row) => row.version === version);
  if (at < 0) throw new HttpError(404, "This version does not exist.");
  const [doc, before] = [docOf(rows[at]!), rows[at + 1] ? docOf(rows[at + 1]!) : { sheet: [], tiles: {} }];
  return { doc: JSON.stringify(doc), changes: rows[at + 1] ? changesOf(before, doc).flatMap(({ id: chart, was, now }) => (now ? [{ id: chart, is: was ? ("Changed" as const) : ("Added" as const) }] : [])) : [] };
}
/** Going back is one more version: what was there stays too. */
export function useVersion({ id, version }: { id: string; version: number }, by: Actor) {
  const doc = JSON.parse(versionOf(id, version).doc) as Doc;
  return saveDashboard({ id, title: doc.title, board: { sheet: doc.sheet, tiles: doc.tiles }, phone: doc.phone ?? null }, by);
}
