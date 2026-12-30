import { actFor, canPress } from "../../sdk/press.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { audit, auditVigie, type AuditResult } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { HttpError, type Actor, type ScopeInput } from "./http.ts";
import { ofApplication, projectHere, toAct, toChange } from "./place.ts";
import { before, type Before, letIn, outboxCan, press, someAppAllows } from "./press.ts";
import { runsThatMatch } from "./runs.ts";
import { inQueue, type Stand, standing } from "./standing.ts";
import { appTokenOf, callAppApi, type TaskAction } from "./tasks.ts";

type BulkState = "dry-run" | "running" | "stopped" | "done";
type BulkDb = { id: string; project_id: string; name: string; action: TaskAction; actor: string; created_at: number; state: BulkState; reason: string | null; filter: string; eligible: string; excluded: number; done: number; failed: number; skipped: number; note: string | null };

/** The runs of a list that match, or some of them by their id. */
export type Picked = { ids?: string[]; filter?: { state?: "waiting" | "running" | "failed"; kind?: string; q?: string; /** What went wrong, as `CAUSE` says it. */ cause?: string } };
/** Where a run stands now. unknown: Vigie holds nothing of it any more. */
export type Standing = Stand["state"] | "unknown";
export type Look = { id: string; /** How many it would touch. */ runs: number; kinds: { kind: string; runs: number }[]; /** Of those, the ones that are only planned for later. */ planned: number; /** Those it leaves alone, by where they stand. */ left: { why: Standing; runs: number }[]; note: string | null };

/** Each one is a call to the app. More than this is said, never cut in silence. */
const MOST = 20_000;
/** What the page of one run offers, where it stands. */
const TOUCHES: Record<TaskAction, readonly Standing[]> = { requeue: ["failed", "held"], "run-now": ["waiting", "scheduled"], cancel: ["waiting", "scheduled", "held"], ignore: ["failed"] };
const DID: Record<TaskAction, string> = { requeue: "Ran many runs again", "run-now": "Ran many runs now", cancel: "Cancelled many runs", ignore: "Dismissed many runs" };
const SAID = { waiting: "Waiting", running: "Running", failed: "Failed for good" };

/** One of them, and how far it is. */
export function bulkOne(id: string) {
  const row = readable().query<BulkDb, [string]>("SELECT * FROM bulk_actions WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "This action is gone.");
  return { ...row, eligible: JSON.parse(row.eligible) as string[] };
}

/**
 * `api`: some of them go through the application's own API, as the person who is signed in there. `outbox`: the kinds that
 * go through the outbox of their app. `deletes`: those of them that it deletes. All as it was when the person looked,
 * because that is what they said yes to.
 */
type Asked = { env: string; api?: boolean; outbox?: string[]; deletes?: string[] };
const placeOf = ({ project_id, filter }: Pick<BulkDb, "project_id" | "filter">) => ({ project: project_id, environment: (JSON.parse(filter) as Asked).env });
/** What can be done to one that stands there. Undefined for the application's own API, which takes them all. */
const touches = (own: ReturnType<typeof outboxCan>, action: TaskAction, state: Standing) => (own ? canPress(own, action, state) : TOUCHES[action].includes(state));
/** Whatever the page that showed them said. */
const standingNow = (ids: readonly string[], { env }: Asked) => standing({ env, to: Date.now() }, ids);

const counted = <K extends string>(of: readonly K[]) => [...Map.groupBy(of, (one) => one)].map(([key, all]) => [key, all.length] as const).toSorted((a, b) => b[1] - a[1]);

/** What would happen, stored. Nothing does until the person presses. */
export async function bulkDryRun({ action, ids, filter, ...scope }: ScopeInput & Picked & { action: TaskAction }, actor: Actor): Promise<Look> {
  letIn(actor, scope.env);
  const found = ids ? { ids: [...new Set(ids)].slice(0, MOST), total: new Set(ids).size } : await runsThatMatch({ ...scope, ...filter, state: filter?.state ?? "failed" }, MOST);
  const now = await standingNow(found.ids, scope);
  const standsOf = (id: string): Standing => now.get(id)?.state ?? "unknown";
  const cans = new Map([...new Set([...now.values()].map(({ kind }) => kind))].map((kind) => [kind, outboxCan(scope.env, kind)]));
  const ownOf = (id: string) => cans.get(now.get(id)?.kind ?? "");
  const stands = found.ids.filter((id) => touches(ownOf(id), action, standsOf(id)));
  // The application's API is in one place. Elsewhere only an outbox that allows it can be asked.
  const reached = ofApplication(scope.env) ? stands : stands.filter(ownOf);
  const known = action === "requeue" ? await before(reached.filter(ownOf), scope.env) : new Map<string, Before>();
  const eligible = reached.filter((id) => !known.get(id)?.unknown);
  const doubtful = reached.length - eligible.length;
  const deleted = eligible.filter((id) => { const own = ownOf(id); return own && actFor(own, action) === "purge"; });
  const note = [
    found.total > found.ids.length && `${found.total} match. This is for ${found.ids.length} of them. Do it again for the rest.`,
    stands.length > reached.length && `${stands.length - reached.length} belong to an app that does not let Vigie act on them.`,
    doubtful > 0 && `${doubtful} may have sent something already, and nobody knows. ${doubtful === 1 ? "It is" : "They are"} left alone: open ${doubtful === 1 ? "it" : "each one"} to queue it again.`,
    deleted.length > 0 && `The app deletes ${deleted.length === 1 ? "it" : `${deleted.length} of them`} for good.`,
  ].filter(Boolean).join(" ") || null;
  const which = ids ? "picked by hand" : [SAID[filter?.state ?? "failed"], filter?.kind, filter?.cause, filter?.q && `“${filter.q}”`].filter(Boolean).join(", ");
  const id = crypto.randomUUID();
  const kindsOf = (ids: readonly string[]) => [...new Set(ids.map((one) => now.get(one)!.kind))];
  const asked: Asked = { env: scope.env, api: eligible.some((one) => !ownOf(one)), outbox: kindsOf(eligible.filter(ownOf)), deletes: kindsOf(deleted) };
  db.query("INSERT INTO bulk_actions (id, project_id, name, action, actor, created_at, state, filter, eligible, excluded, note) VALUES (?, ?, ?, ?, ?, ?, 'dry-run', ?, ?, ?, ?)").run(id, projectHere() ?? DEFAULT_PROJECT, `${eligible.length} ${eligible.length === 1 ? "run" : "runs"} · ${which}`, action, actor.name, Date.now(), JSON.stringify({ ...filter, ...asked }), JSON.stringify(eligible), found.ids.length - eligible.length, note);
  return {
    id,
    runs: eligible.length,
    kinds: counted(eligible.map((one) => now.get(one)!.kind)).map(([kind, runs]) => ({ kind, runs })),
    planned: eligible.filter((one) => now.get(one)!.state === "scheduled").length,
    left: counted(found.ids.filter((one) => !touches(ownOf(one), action, standsOf(one))).map(standsOf)).map(([why, runs]) => ({ why, runs })),
    note,
  };
}

/** Another process may hold Vigie's own database for longer than a write waits, as a backup does, or the disk is full for a while. The runs were asked for, so what came of them is written when it can be. */
const PASSES = /^SQLITE_(BUSY|LOCKED|FULL|IOERR)/;
async function surely<T>(write: () => T): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return write();
    } catch (error) {
      if (!PASSES.test((error as { code?: string }).code ?? "")) throw error;
      if (tries === 1) console.error("A bulk action waits for Vigie's own database:", String(error));
      await Bun.sleep(Math.min(tries, 30) * 1000);
    }
  }
}

const stop = (id: string, note: string) => db.query("UPDATE bulk_actions SET state = 'stopped', note = ? WHERE id = ?").run(note, id);
const howItWent = ({ done, failed, skipped }: Pick<BulkDb, "done" | "failed" | "skipped">) => `${done} done, ${failed} refused, ${skipped} gone`;
const targetOf = ({ id, name }: BulkDb) => ({ type: "tasks", id, name });

/** A server that stopped halfway through does not go on by itself: the person may have lost the right since, and the runs may have changed. */
export function stopUnfinished() {
  for (const row of db.query<BulkDb, []>("SELECT * FROM bulk_actions WHERE state = 'running'").all()) {
    stop(row.id, `Vigie was restarted after ${row.done + row.failed + row.skipped} of ${(JSON.parse(row.eligible) as string[]).length}. Nothing else was changed.`);
    auditVigie(DID[row.action], { target: targetOf(row), permission: "tasks:act", at: placeOf(row), result: "failed", reason: `${row.reason ?? ""}, asked by ${row.actor} · ${howItWent(row)}, stopped by a restart` });
  }
}

/** Starts it, or goes on where it stopped. The audit gets one line when it is over, with what came of it. */
export function bulkRun(input: { id: string; reason: string }, actor: Actor) {
  const reason = input.reason.trim();
  if (!reason) throw new HttpError(400, "Say why, so the audit log explains this later.");
  if (!someAppAllows()) toAct(actor, config.mainEnvironment);
  const row = toChange<BulkDb>(actor, "tasks:act", "bulk_actions", input.id);
  const { env, api = true } = JSON.parse(row.filter) as Asked;
  letIn(actor, env);
  if (api) {
    if (!config.appApiUrl) throw new HttpError(409, "Bulk actions need VIGIE_APP_API_URL. Nothing was changed.");
    appTokenOf(actor);
  }
  // Said by the row itself, so that two clicks start it once.
  if (!db.query("UPDATE bulk_actions SET state = 'running', reason = ?, note = NULL WHERE id = ? AND state IN ('dry-run', 'stopped')").run(reason, input.id).changes) throw new HttpError(409, "This bulk action already ran.");
  const written = (result: AuditResult, stopped = "") => audit(actor, DID[row.action], { target: targetOf(row), permission: "tasks:act", at: placeOf(row), result, reason: `${reason} · ${howItWent(bulkOne(row.id))}${stopped}` });
  void run({ ...row, reason }, actor)
    .then(({ done, failed }) => surely(() => written(failed && !done ? "failed" : "done")))
    .catch(async (error: unknown) => {
      if (!(error instanceof HttpError)) console.error("A bulk action stopped:", error);
      const why = error instanceof HttpError ? error.text : String(error);
      await surely(() => stop(row.id, `It stopped: ${why}`));
      await surely(() => written("failed", `, stopped: ${why}`));
    })
    .catch((error: unknown) => console.error("What came of a bulk action could not be written:", error));
  return { ok: true };
}

/** So many calls at once, then a breath. */
const BATCH = 10;
/** Where they stand is read again for so many at a time: the last ones may be minutes away from the press. */
const LOOKED_AT = 500;
/** When the first ones all fail alike, the app or the sign-in is the problem: a thousand more calls would not help. */
const ALIKE = 20;
async function run({ id, action, reason, eligible, filter, done, failed, skipped }: BulkDb, actor: Actor) {
  const runs = JSON.parse(eligible) as string[];
  const asked = JSON.parse(filter) as Asked;
  const byOutbox = new Set(asked.outbox);
  /** The application has one API, in one place, and it may have other runs of the same ids. */
  const byApi = async (task: string) => {
    if (!ofApplication(asked.env)) throw new HttpError(409, "The app no longer lets Vigie act on these. Nothing was changed.");
    await callAppApi(actor, `/v1/tasks/${encodeURIComponent(task)}/actions/${action}`, { reason });
    return "done" as const;
  };
  let [alike, why] = [0, ""];
  let now = new Map<string, Stand>();
  let known = new Map<string, Before>();
  for (let at = done + failed + skipped, looked = at; at < runs.length; at += BATCH) {
    if (at >= looked) {
      const next = runs.slice(at, at + LOOKED_AT);
      now = await standingNow(next, asked);
      known = await before(next.filter((one) => byOutbox.has(now.get(one)?.kind ?? "")), asked.env);
      looked = at + LOOKED_AT;
    }
    const batch = runs.slice(at, at + BATCH);
    const answers = await Promise.all(batch.map(async (task) => {
      // It moved since the person looked: their "yes" was not about what it is now.
      const stand = now.get(task);
      if (!stand) return "gone" as const;
      const isOwn = byOutbox.has(stand.kind);
      const own = isOwn ? outboxCan(asked.env, stand.kind) : undefined;
      // An outbox that no longer allows it says so by itself.
      if (!(isOwn && !own) && !touches(own, action, inQueue(stand))) return "gone" as const;
      // That an app deletes them was said with their number. What may leave twice was not in it.
      const does = isOwn ? press({ id: task, env: asked.env, action, reason: reason ?? "", sure: asked.deletes?.includes(stand.kind) }, actor, { stand, known: known.get(task) }).then((said) => (said.ok ? ("done" as const) : { refused: said.ask })) : byApi(task);
      return does.catch((error: unknown) => (error instanceof HttpError && error.status === 404 ? ("gone" as const) : { refused: error instanceof HttpError ? error.text : String(error) }));
    }));
    for (const answer of answers) {
      if (answer === "gone") { skipped++; continue; }
      if (answer === "done") { done++; alike = 0; continue; }
      failed++;
      alike = answer.refused === why ? alike + 1 : 1;
      why = answer.refused;
    }
    await surely(() => db.query("UPDATE bulk_actions SET done = ?, failed = ?, skipped = ?, note = ? WHERE id = ?").run(done, failed, skipped, why ? `Last refusal: ${why}`.slice(0, 300) : null, id));
    if (alike >= ALIKE) throw new HttpError(409, `${ALIKE} in a row failed the same way. ${why}`);
    if (at + BATCH < runs.length) await Bun.sleep(100);
  }
  await surely(() => db.query("UPDATE bulk_actions SET state = 'done' WHERE id = ?").run(id));
  return { done, failed };
}
