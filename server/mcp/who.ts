import { accountName, loadPeople, personName } from "../lib/appdb.ts";
import { idFor, ref } from "./ids.ts";
import { mayHere } from "./place.ts";
import { type Call } from "./tool.ts";

/**
 * How people and accounts are named to this caller. Whoever may not know who they are already reads aliases from
 * telemetry (server/access/personal.ts), and an alias has no name to look up.
 */
export async function people(call: Call) {
  const shown = mayHere(call.actor.access, "personal-data:read", { project: call.project, environment: call.environment });
  if (shown) await loadPeople();
  return {
    shown,
    person: (id: string) => (id ? { ...ref("person", id), name: (shown && personName(id)) || id } : undefined),
    account: (id: string) => (id ? { id: idFor("account", id), name: (shown && accountName(id)) || id } : undefined),
  };
}
