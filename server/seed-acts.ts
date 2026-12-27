import { query } from "./lib/clickhouse.ts";
import { type Remembered, shopActs, type ShopAction } from "./seed.ts";

const ACTIONS: readonly ShopAction[] = ["requeue", "run-now", "cancel", "ignore"];

/** What the shop itself would read in its own table of jobs. The demo has none, so it asks for what it sent. */
async function remembered(id: string): Promise<Remembered | undefined> {
  const [run] = await query<Omit<Remembered, "held"> & { ended: number }>(
    `SELECT argMax(LogAttributes['task.key'], Timestamp) AS key, argMax(AccountId, Timestamp) AS account, max(LogAttributes['task.integration']) AS integration, max(toUInt32OrZero(LogAttributes['task.attempt'])) AS tries, replaceOne(argMax(LogAttributes['operation'], Timestamp), 'task.', '') AS kind, countIf(LogAttributes['action'] = 'task.attempt') AS ended
     FROM logs WHERE Timestamp > now() - INTERVAL 8 DAY AND LogAttributes['task.id'] = {id:String} AND LogAttributes['action'] IN ('task.attempt', 'task.started') GROUP BY LogAttributes['task.id']`,
    { params: { id } },
  );
  return run && { ...run, tries: Number(run.tries), held: Number(run.ended) === 0 };
}

/** The part of the shop's own API that Vigie calls when someone presses Retry, Run now, Cancel or Dismiss. */
export async function shopApi(request: Request): Promise<Response | undefined> {
  const [, id, action] = /^\/v1\/tasks\/([^/]+)\/actions\/([a-z-]+)$/.exec(new URL(request.url).pathname) ?? [];
  if (!id || request.method !== "POST" || !ACTIONS.includes(action as ShopAction)) return;
  if (!request.headers.get("authorization")?.startsWith("Bearer ")) return Response.json({ message: "Sign in to the shop first" }, { status: 401 });
  const did = await shopActs(decodeURIComponent(id), action as ShopAction, remembered);
  if (did === "done") return Response.json({ ok: true });
  return did === "gone" ? Response.json({ message: "The shop has no such run" }, { status: 404 }) : Response.json({ message: "The shop is still being filled. Try again in a minute" }, { status: 409 });
}
