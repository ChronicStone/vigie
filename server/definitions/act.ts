import { type ActionJson, type FieldsJson, type ManifestJson } from "../../sdk/json/index.ts";
import { allow } from "../access/door.ts";
import { heldIn } from "../access/can.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { type Actor, HttpError } from "../api/http.ts";
import { fetchChecked } from "../lib/checked-url.ts";
import { audit } from "../state/audit.ts";
import { callApp } from "./calls.ts";
import { definitionsOf, isPrivateUrlTrusted } from "./store.ts";

/** What a page needs to draw the button and ask what it must ask. */
export type Offered = { id: string; title: string; confirm?: string; ask: FieldsJson; needs: ActionJson["needs"]; /** Whether this person may press it. */ may: boolean };

export function offered(manifest: ManifestJson, project: string, by: Actor): Offered[] {
  const held = new Set<string>(heldIn(by.access, project));
  return Object.entries(manifest.actions).map(([id, { title, confirm, ask = {}, needs }]) => ({ id, title: title ?? spoken(id), ...(confirm && { confirm }), ask, needs, may: held.has(needs) }));
}
const spoken = (id: string) => id.split("/").at(-1)!.replace(/[-_]/g, " ").replace(/^./, (first) => first.toUpperCase());

const PATIENCE = 30_000;
const LONGEST = 2_000;

/** Presses a button of the team's own: the right is checked, the app does it, and it is written down whatever came of it. */
export async function act(project: string, { id, env, input }: { id: string; env: string; input: Readonly<Record<string, unknown>> }, by: Actor): Promise<{ says: string }> {
  const { actions } = definitionsOf(project).manifest;
  if (!Object.hasOwn(actions, id)) throw new HttpError(404, "This button is gone from the definitions.");
  const action = actions[id]!;
  const permission = action.needs as ProjectPermission;
  allow(by.access, permission, { project, environment: env });
  const given = accepted({ ...action.with, ...action.ask }, input, new Set(action.optional));
  const title = action.title ?? spoken(id);
  // Which one it was for is worth keeping. What was typed may say more than it should.
  const details = { target: { type: "action", id, name: title }, permission, at: { project, environment: env }, changes: Object.fromEntries(Object.keys(action.with ?? {}).map((name) => [name, { before: null, after: given[name] }])) };
  try {
    const said = "post" in action.does ? await post(project, action.does.post, given) : await callApp({ project, environment: env, does: `actions/${id}/run`, input: given, asker: { id: by.id, name: by.name, through: by.through }, patience: PATIENCE });
    audit(by, "Pressed a button of the app", details);
    return { says: typeof said === "string" && said ? said : `${title}: done.` };
  } catch (error) {
    audit(by, "Pressed a button of the app", { ...details, result: "failed", reason: error instanceof HttpError ? error.text : String(error) });
    throw error;
  }
}

/** Only what the definition names, each of the kind it says. */
function accepted(fields: FieldsJson, input: Readonly<Record<string, unknown>>, optional: ReadonlySet<string> = new Set()): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([name]) => !optional.has(name) || (input[name] ?? "") !== "").map(([name, field]) => {
      const value = input[name];
      const label = "title" in field && field.title ? field.title : spoken(name);
      if (value === undefined || value === null || value === "") throw new HttpError(400, `${label} is missing.`);
      if (field.kind === "choice" && !field.values.includes(String(value))) throw new HttpError(400, `${label} is one of ${field.values.join(", ")}.`);
      if (["number", "money", "reading", "duration"].includes(field.kind)) {
        const number = Number(value);
        if (!Number.isFinite(number)) throw new HttpError(400, `${label} is a number.`);
        return [name, number];
      }
      if (field.kind === "flag") return [name, value === true || value === "true"];
      if (typeof value !== "string" && typeof value !== "number") throw new HttpError(400, `${label} is a text.`);
      // Cut in silence, the app would act on another text than the one that was typed.
      if (String(value).length > LONGEST) throw new HttpError(400, `${label} is too long: ${String(value).length.toLocaleString("en-US")} characters, and 2,000 at most.`);
      return [name, String(value)];
    }),
  );
}

async function post(project: string, address: string, body: object) {
  const allowPrivate = isPrivateUrlTrusted(project, address);
  const response = await fetchChecked(address, { allowPrivate, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE) }).catch((error: unknown) => {
    if (error instanceof HttpError) throw error;
    const host = URL.canParse(address) ? new URL(address).hostname : address;
    throw new HttpError(502, `${host} did not answer.`);
  });
  await response.body?.cancel();
  if (!response.ok) throw new HttpError(502, `${new URL(address).hostname} answered ${response.status}.`);
  return undefined;
}

