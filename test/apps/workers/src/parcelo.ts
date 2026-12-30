import { vigie } from "@vigiejs/sdk/worker";
import type { Env } from "./worker.ts";

/** Nothing follows `fetch` in a Worker, so the call says itself what it is. */
async function ask(env: Env, path: string, body: object) {
  const answer = await vigie.call("Parcelo", { operation: `POST ${path}`, outcome: ({ ok, status }) => (ok ? "ok" : { failed: String(status) }) }, () =>
    fetch(`${env.PARCELO_URL}${path}`, { method: "POST", body: JSON.stringify(body) }),
  );
  if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
}

export const ship = (env: Env, order: string) => ask(env, "/labels", { order });
export const collect = (env: Env) => ask(env, "/pickups", {});
