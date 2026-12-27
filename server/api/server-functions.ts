import { administer } from "../access/door.ts";
import { isProjectPermission, type Permission } from "../access/permissions.ts";
import { actorOf } from "../auth.ts";
import { asCaller, PROJECT_HEADER } from "./caller.ts";
import { type Actor, HttpError } from "./http.ts";
import { admit } from "./place.ts";

/** Runs a server function for whoever sent the request, once they are known to have the right it names. */
export async function runFor<T>(request: Request, permission: Permission, environment: unknown, run: (actor: Actor) => T): Promise<Awaited<T>> {
  const actor = await actorOf(request, { allowLate: true });
  if (!actor) throw new HttpError(401, "Sign in first.");
  return await asCaller(actor, request.headers.get(PROJECT_HEADER), () => {
    if (isProjectPermission(permission)) admit(actor, permission, environment);
    else administer(actor.access, permission);
    return run(actor);
  });
}
