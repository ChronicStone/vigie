import { type AppJson, type Problem } from "../../sdk/json/index.ts";
import { RELEASED } from "../../sdk/paths.ts";
import { can, reach } from "../access/can.ts";
import { allow, visit } from "../access/door.ts";
import { labelFor } from "../access/environment-words.ts";
import { PERMISSIONS, type ProjectPermission } from "../access/permissions.ts";
import { DEFAULT_PROJECT, projectNamed } from "../access/store.ts";
import { syncCodeAlerts } from "../alerts.ts";
import { environmentRead } from "../api/environment-said.ts";
import { HttpError, route, type Actor } from "../api/http.ts";
import { projectHere } from "../api/place.ts";
import { version as vigie } from "../../package.json";
import { config } from "../config.ts";
import { check } from "../contract/check.ts";
import { checkAddress, checkAddressLive, mayUsePrivateAddress } from "../lib/checked-url.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { saveRules } from "../state/redaction.ts";
import { against, type Finding } from "./against.ts";
import { keyForApps } from "./calls.ts";
import { type Change, changes, needsOf } from "./changes.ts";
import { madeOnPages } from "./export.ts";
import { keepFlows } from "./flow-lines.ts";
import { frameOf } from "./frame.ts";
import { type Carried, carriedBy, type LeftBehind } from "./carried.ts";
import { type Differs, isPart, joined, MAIN, ownersOf, partsOf, type Whole } from "./parts.ts";
import { reviewed } from "./reviewed.ts";
import { seenIn } from "./seen.ts";
import { definitionsOf, EDITING, envChannelsIn, keep, type Kept, NO_APP, type Places, urlsIn, versionOf, versionsOf } from "./store.ts";
import { understood } from "./understood.ts";

/** A change, and whether whoever asks may make it. */
type Planned = Change & { /** What it takes that they do not hold, in words. */ lacks?: string; /** The other parts that say this too. */ also?: string[] };
export type Plan = { project: string; /** The version of this Vigie, for whoever wrote definitions with a newer one. One before 2.4 does not say it. */ vigie?: string; version: number; changes: Planned[]; /** Some were of another part, and become those of this one. */ claims?: true; /** What another part had first, and goes on saying. */ differs: Differs[]; problems: Problem[]; findings: Finding[] } & Partial<Moved>;
/** What charts and alerts made on a page name by its name of V1. Only when some do. */
type Moved = { carried: Carried[]; left: LeftBehind[] };
const movedBy = (project: string, app: AppJson): Partial<Moved> => { const { carried, left } = carriedBy(project, app, definitionsOf(project)); return { ...(carried.length && { carried }), ...(left.length && { left }) }; };
export type Applied = { project: string; vigie: string; /** The version that was applied after these were written: they were kept by a CI on a day when Vigie was away, and stay out. */ late?: number; version: number; changes: Planned[]; /** What an app is given so that it answers this Vigie. */ key: string; /** The environment its alerts watch, when one of them is new or another. */ watched?: string } & Partial<Moved>;

/** Whoever reads a project may look at what would change. The token of a CI changes it, and reads nothing of what was sent. */
const comesFor = ({ access }: Actor): ProjectPermission => (reach(access, "telemetry:read").length ? "telemetry:read" : "releases:write");

const BIGGEST = 4 * 1024 * 1024;

const trustedSetOf = (kept: Kept) => (kept.privateUrls === null ? new Set([...urlsIn(kept.app).map(({ url }) => url), ...envChannelsIn(kept.app)]) : new Set(kept.privateUrls));

/** The addresses this adds, for whoever may not add one on the private network. Those already there go on working. */
function newAddresses(now: Kept, next: AppJson, by: Actor) {
  if (mayUsePrivateAddress(by, { forDefinitions: true })) return [];
  const trusted = trustedSetOf(now);
  return urlsIn(next).filter(({ url }) => !trusted.has(url));
}
const inWordsOf = ({ says, fix }: Problem) => `${says}${fix ? ` ${fix}` : ""}`;
const refusedAt = (at: string, error: unknown, by: Actor): Problem => ({
  at,
  says: error instanceof HttpError ? error.text : "This address is not allowed.",
  ...(by.access.principal.type === "service" && { fix: "For a CI, an owner makes its token again in Settings, Keys." }),
});
function privateProblems(now: Kept, next: AppJson, by: Actor): Problem[] {
  return newAddresses(now, next, by).flatMap(({ at, url }) => { try { checkAddress(url); return []; } catch (error) { return [refusedAt(at, error, by)]; } });
}
/** The same, with where each name leads. */
async function privateProblemsLive(now: Kept, next: AppJson, by: Actor): Promise<Problem[]> {
  return (await Promise.all(newAddresses(now, next, by).map(({ at, url }) => checkAddressLive(url).then(() => [], (error) => [refusedAt(at, error, by)])))).flat();
}

/** What would change, what is wrong, and what the telemetry of the last days says about it. Changes nothing. */
export async function plan({ app: sent, places, part: named }: Sent, environment: string, by: Actor): Promise<Plan> {
  const project = visit(by.access, comesFor(by), projectHere());
  const checked = check.app(sent);
  const now = definitionsOf(project);
  const { version } = now;
  if (!checked.ok) return { project, vigie, version, changes: [], differs: [], problems: checked.problems, findings: [] };
  const part = partOf(named, now);
  const whole = joined(now, part, { app: checked.value, places: placesOf(places) });
  const problems = [...reviewed(whole.app), ...elsewhere(checked.value, project), ...(await privateProblemsLive(now, whole.app, by))];
  return { project, vigie, version, changes: planned(now, whole, part, project, by), ...(!Bun.deepEquals(now.owners, whole.owners) && { claims: true }), differs: whole.differs, problems, ...(comesFor(by) === "telemetry:read" && movedBy(project, whole.app)), findings: problems.length || comesFor(by) !== "telemetry:read" ? [] : await against(understood(checked.value), project, environment, by) };
}

/** What `vigie check` and `vigie apply` send. `part`: which app of the project this is, when several define their own. */
type Sent = { app?: unknown; places?: unknown; part?: unknown };
function partOf(named: unknown, now: Whole): string {
  const parts = partsOf(now);
  // Forgetting it would define everything twice.
  if (named === undefined && parts.length && !parts.includes(MAIN)) throw new HttpError(422, `The apps of this project define their own: ${parts.join(", ")}. Say which one this is, such as --part ${parts[0]}.`);
  if (named === undefined) return MAIN;
  if (typeof named !== "string" || !isPart(named)) throw new HttpError(422, `The name of a part is one word, such as "api".`);
  return named;
}

/** All of it or none of it: a definition that is wrong, or that one may not make, leaves everything as it was. */
export function apply(sent: Sent & { note?: unknown; /** Each save of a file, one after the other. */ editing?: unknown; /** The version it was compared with. */ over?: unknown; /** When they were written, for those that come late. */ made?: unknown }, by: Actor): Applied {
  const project = visit(by.access, comesFor(by), projectHere());
  const checked = check.app(sent.app);
  const now = definitionsOf(project);
  const [last] = versionsOf(project);
  if (typeof sent.made === "number" && last && last.at > sent.made) return { project, vigie, version: now.version, late: now.version, changes: [], key: keyForApps() };
  const part = partOf(sent.part, now);
  const whole = checked.ok ? joined(now, part, { app: checked.value, places: placesOf(sent.places) }) : undefined;
  const problems = checked.ok ? [...reviewed(whole!.app), ...elsewhere(checked.value, project), ...privateProblems(now, whole!.app, by)] : checked.problems;
  if (!whole || problems.length) throw new HttpError(422, problems.map(({ at, says, fix }) => `${at}: ${says}${fix ? ` ${fix}` : ""}`).join("\n"));
  return use(project, { ...whole, part, note: sent.editing ? EDITING : String(sent.note ?? "").slice(0, 500), over: sent.over }, by);
}

/** An app that is no more: what only it defined leaves. */
export function forget(named: unknown, by: Actor): Applied {
  const project = visit(by.access, "telemetry:read", projectHere());
  const now = definitionsOf(project);
  const part = partOf(named, now);
  const parts = partsOf(now);
  if (!parts.includes(part)) throw new HttpError(404, `No part is called "${part}".${parts.length ? ` There is ${parts.join(", ")}.` : " Nothing was applied yet."}`);
  return use(project, { ...joined(now, part, { app: NO_APP, places: {} }), part, note: `Without ${part}` }, by);
}

/** Goes back to what an earlier version said. It is a version of its own, so this can be undone too. */
export function restore(version: number, by: Actor): Applied {
  const project = visit(by.access, "telemetry:read", projectHere());
  const kept = versionOf(project, version);
  if (!kept) throw new HttpError(404, `There is no version ${version}.`);
  if (kept.app === NO_APP) throw new HttpError(409, `Version ${version} was written for an earlier Vigie. Apply it again from its commit.`);
  return use(project, { ...kept, note: `Back to version ${version}` }, by);
}

function use(project: string, { part, note, over, ...whole }: Whole & { part?: string; note: string; over?: unknown }, by: Actor): Applied {
  const now = definitionsOf(project);
  const { version } = now;
  const { app, places, owners } = whole;
  if (over !== undefined && over !== version) throw new HttpError(409, `Someone applied version ${version} in the meantime. Run it again to see what would change now.`);
  const wanted = planned(now, whole, part, project, by);
  // Whose it is may change while all of it says the same.
  if (!wanted.length && Bun.deepEquals(now.owners, owners)) return { project, vigie, version, changes: [], key: keyForApps() };
  // Refused by the first right that is missing, and written down as any refusal is.
  const moved = [...new Set([...Object.keys(now.owners), ...Object.keys(owners)])].filter((at) => !Bun.deepEquals(ownersOf(now, at), ownersOf(whole, at)));
  for (const permission of new Set([...wanted.flatMap(({ needs }) => needs), ...moved.flatMap((at) => needsOf(app, at))])) allow(by.access, permission, { project });
  const badPrivate = privateProblems(now, app, by);
  if (badPrivate.length) throw new HttpError(403, inWordsOf(badPrivate[0]!));
  const trusted = trustedSetOf(now);
  const nextKeys = [...new Set([...urlsIn(app).map(({ url }) => url), ...envChannelsIn(app)])];
  const privateUrls = mayUsePrivateAddress(by, { forDefinitions: true }) ? null : nextKeys.filter((key) => trusted.has(key));
  const names = movedBy(project, app);
  const kept = keep(project, { app, places, owners, by: by.name, note, privateUrls });
  inForce(project, app);
  audit(by, "Applied definitions", { target: { type: "definitions", id: kept.version, name: `Version ${kept.version}` }, at: { project }, changes: { definitions: { before: version, after: wanted.slice(0, 100).map(({ at, does }) => `${does} ${at}`) } } });
  return { project, vigie, version: kept.version, changes: wanted, key: keyForApps(), ...(wanted.some(({ at, does }) => at.startsWith("alerts/") && does !== "remove") && { watched: labelFor(config.alertEnvironment) }), ...names };
}

/** What does not read the definitions each time it needs them. */
function inForce(project: string, { project: about }: AppJson) {
  saveRules(project, "code", about?.redact ?? {});
  syncCodeAlerts();
  // The steps of a flow that is new are gathered behind: nobody waits for that to apply.
  void keepFlows().catch((error: unknown) => console.error("The steps of flows could not be written down, tried again in a minute:", error));
}

const planned = (from: Whole, to: Whole, part: string | undefined, project: string, by: Actor): Planned[] =>
  changes(from.app, to.app).map((change) => {
    const also = change.does === "change" && part ? ownersOf(to, change.at.startsWith("project/") ? "project" : change.at).filter((owner) => owner !== part) : [];
    const missing = change.needs.filter((permission) => !can(by.access, permission, { project }));
    return { ...change, ...(also.length && { also }), ...(missing.length && { lacks: missing.map((permission: ProjectPermission) => PERMISSIONS[permission].says).join(", and ") }) };
  });

/** Definitions that name another project than the one they are sent to. */
function elsewhere({ project: about }: AppJson, project: string): Problem[] {
  const meant = about && projectNamed(authDb, about.id);
  return meant && meant.id !== project ? [{ at: "project", says: `These are the definitions of "${about.id}", and this is another project.`, fix: `Say --project ${about.id}.` }] : [];
}

function placesOf(sent: unknown): Places {
  if (typeof sent !== "object" || sent === null) return {};
  return Object.fromEntries(Object.entries(sent).filter((each): each is [string, string] => typeof each[1] === "string" && each[1].length < 500).slice(0, 5000));
}

async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > BIGGEST) throw new HttpError(413, "These definitions are over 4 MB. A component that brings a large library is the usual reason.");
  try {
    const body = JSON.parse(text) as unknown;
    if (typeof body === "object" && body !== null && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {}
  throw new HttpError(400, "Send definitions as JSON. `vigie apply` does it for you.");
}

// Each change asks for its own right, so whoever may read may at least look at what would change.
route("GET", "/api/definitions", "telemetry:read", ({ url, actor }) => {
  const project = visit(actor.access, "telemetry:read", projectHere());
  const wanted = Number(url.searchParams.get("version") ?? 0);
  const kept = wanted ? versionOf(project, wanted) : definitionsOf(project);
  if (!kept) throw new HttpError(404, `There is no version ${wanted}.`);
  const { manifest: _, ...sent } = kept;
  return { project, environment: config.mainEnvironment, ...sent, versions: versionsOf(project), key: keyForApps() };
});
route("GET", "/api/definitions/seen", "telemetry:read", ({ url, actor }) => {
  const project = visit(actor.access, "telemetry:read", projectHere());
  const environment = url.searchParams.get("environment");
  return seenIn(environment ? environmentRead(project, environment) : config.mainEnvironment);
});
route("GET", "/api/definitions/export", "telemetry:read", ({ actor }) => {
  visit(actor.access, "telemetry:read", projectHere());
  return madeOnPages();
});
// Drawn inside a page of this same Vigie, and nowhere else.
route("GET", "/api/definitions/component", "telemetry:read", ({ url, actor }) => frameOf(visit(actor.access, "telemetry:read", url.searchParams.get("project") ?? projectHere()), url.searchParams.get("name") ?? ""));
route("POST", RELEASED.plan, comesFor, async ({ request, actor }) => {
  const { environment, ...sent } = await bodyOf(request);
  return plan(sent, typeof environment === "string" ? environmentRead(projectHere() ?? DEFAULT_PROJECT, environment) : config.mainEnvironment, actor);
});
route("POST", RELEASED.apply, comesFor, async ({ request, actor }) => {
  const sent = await bodyOf(request);
  const project = visit(actor.access, comesFor(actor), projectHere());
  const checked = check.app(sent.app);
  if (checked.ok) {
    const now = definitionsOf(project);
    const whole = joined(now, partOf(sent.part, now), { app: checked.value, places: placesOf(sent.places) });
    const problems = await privateProblemsLive(now, whole.app, actor);
    if (problems.length) throw new HttpError(403, inWordsOf(problems[0]!));
  }
  return apply(sent, actor);
});
route("POST", "/api/definitions/forget", "telemetry:read", async ({ request, actor }) => forget((await bodyOf(request)).part, actor));
route("POST", "/api/definitions/restore", "telemetry:read", async ({ request, actor }) => restore(Number((await bodyOf(request)).version), actor));
