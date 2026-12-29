import { administer, visit } from "../access/door.ts";
import { isProjectPermission, type Permission } from "../access/permissions.ts";
import { type Session } from "../access/sessions.ts";
import { type Doer } from "../access/types.ts";
import { asCaller, PROJECT_HEADER } from "./caller.ts";
import { HttpError } from "../lib/http-error.ts";
import { projectHere } from "./place.ts";
export { HttpError };

/** `session` and `twoFactorBy` belong to people who signed in: a token and local mode have neither. */
export type Actor = Doer & { id: string; through: "app" | "mcp" | "api"; session?: Session; twoFactorBy?: number | null };

/**
 * The few raw HTTP routes: streams, and what machines call with a token. Everything the app reads goes through typed
 * server functions. A route opens to whoever holds its permission somewhere, and the handler checks the place it is given.
 */
type Ctx = { request: Request; url: URL; actor: Actor };
type Opens = Permission | /** For a route that two kinds of callers have two reasons to call. */ ((actor: Actor) => Permission);
type Route = { method: string; path: string; opens: Opens; handler: (ctx: Ctx) => unknown | Promise<unknown> };
const routes: Route[] = [];
export const route = (method: "GET" | "POST", path: string, opens: Opens, handler: Route["handler"]) => void routes.push({ method, path, opens, handler });

export async function dispatch(request: Request, url: URL, actor: Actor): Promise<Response> {
  const found = routes.find((r) => r.method === request.method && r.path === url.pathname);
  if (!found) return Response.json({ error: "No such route" }, { status: 404 });
  try {
    const { opens, handler } = found;
    const permission = typeof opens === "function" ? opens(actor) : opens;
    const result = isProjectPermission(permission)
      ? await asCaller(actor, request.headers.get(PROJECT_HEADER) ?? url.searchParams.get("project"), () => {
          // The one it names, or for someone with several projects, the one it reads.
          visit(actor.access, permission, projectHere());
          return handler({ request, url, actor });
        })
      : await asCaller(actor, null, () => {
          administer(actor.access, permission);
          return handler({ request, url, actor });
        });
    return result instanceof Response ? result : Response.json(result ?? { ok: true });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.text }, { status: error.status });
    console.error(`${request.method} ${url.pathname}:`, error);
    return Response.json({ error: "Something failed on the server." }, { status: 500 });
  }
}

/** The time and environment every screen shares. */
export type ScopeInput = { env: string; from: number; to: number; services?: string };
export type Scope = { from: number; to: number; env: string; services: string[]; bucket: number };

const BUCKETS = [10, 30, 60, 300, 600, 1800, 3600, 10800, 21600, 86400];

export function scopeOf(input: ScopeInput, points = 72): Scope {
  const seconds = Math.max(1, (input.to - input.from) / 1000 / points);
  const bucket = BUCKETS.find((b) => b >= seconds) ?? 86400;
  return { from: input.from, to: input.to, env: input.env, services: (input.services ?? "").split(",").filter(Boolean), bucket };
}

/** A moment as the app reads it, in ms. */
export const MS = (column: string) => `toUnixTimestamp64Milli(toDateTime64(${column}, 3))`;
export const dt = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace("T", " ");

export function scopeParams(scope: Scope) {
  return { from: dt(scope.from), to: dt(scope.to), env: scope.env, services: scope.services.length ? scope.services : undefined, bucket: scope.bucket };
}

/** The WHERE clause shared by every read of logs or spans. */
export function where(scope: Scope, time = "Timestamp") {
  const parts = [`${time} >= toDateTime64({from:String}, 3)`, `${time} < toDateTime64({to:String}, 3)`, "Environment = {env:String}"];
  if (scope.services.length) parts.push("ServiceName IN {services:Array(String)}");
  return parts.join(" AND ");
}

export const bucketOf = (column: string) => `toUnixTimestamp(toStartOfInterval(${column}, toIntervalSecond({bucket:UInt32}))) * 1000`;
/** Every bucket of a window, so a row's trend has one slot per moment instead of one per moment it was busy. */
export function bucketTimes(scope: Scope) {
  const step = scope.bucket * 1000;
  const times: number[] = [];
  for (let t = Math.floor(scope.from / step) * step; t < scope.to; t += step) times.push(t);
  return times;
}

/** Empty time buckets become zeros, so a quiet minute reads as quiet instead of disappearing. */
export const fillTime = `ORDER BY t WITH FILL FROM toUnixTimestamp(toStartOfInterval(toDateTime64({from:String}, 3), toIntervalSecond({bucket:UInt32}))) * 1000 TO toUnixTimestamp(toDateTime64({to:String}, 3)) * 1000 STEP {bucket:UInt32} * 1000`;
