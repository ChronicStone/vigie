/** What is sent about the work never changes how the work ends. What the adapters do inside your app goes through here. */
import { whyOf } from "./why.ts";

const MOST_TOLD = 20;
const told = new Set<string>();
/** Said once for each reason: an app that fails to send something usually fails at every request. */
export function unsent(error: unknown, what = "Something about this app could not be sent"): void {
  const said = `[vigie] ${what}, and the app goes on: ${whyOf(error)}`;
  if (told.has(said) || told.size >= MOST_TOLD) return;
  told.add(said);
  console.warn(said);
}

/** Runs what only Vigie needs. An error in it is said and forgotten, also when it comes later. `what` names what then did not happen. */
export function quietly<T>(run: () => T, what?: string): T | undefined {
  try {
    const result = run();
    if (result instanceof Promise) return result.catch((error: unknown) => unsent(error, what)) as T;
    return result;
  } catch (error) {
    unsent(error, what);
    return undefined;
  }
}

/** JSON has no bigint, and one id of Prisma or Postgres would lose the event and all those sent with it. Written in place, as text. */
export function writeBigints(held: unknown, seen = new Set<object>()): void {
  if (typeof held !== "object" || held === null || ArrayBuffer.isView(held) || seen.has(held)) return;
  seen.add(held);
  const own = held as Record<string, unknown>;
  for (const key of Object.keys(own)) {
    const value = own[key];
    if (typeof value === "bigint") own[key] = String(value);
    else writeBigints(value, seen);
  }
}

/** Docker gives an app 10 seconds to stop. What Vigie takes of them, the app does not have to close what is its own. */
const LONGEST_MS = 2_000;
/** Waits for what is still being sent, but not for a Vigie that does not answer. Never fails, and says whether it was over in time. */
export async function briefly(sending: Promise<unknown> | undefined, most = LONGEST_MS): Promise<boolean> {
  if (!sending) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<false>((resolve) => void (timer = setTimeout(resolve, most, false)));
  const over = await Promise.race([sending.then(() => true, () => true), enough]);
  clearTimeout(timer);
  return over;
}

type Context = { setValue(key: symbol, value: unknown): Context };
type Contexts = { active(): Context; with<T>(context: Context, run: () => T): T };
/** What is sent to Vigie is no call of the app: whoever follows the app, ours or somebody else's, has no step for it. These are the names that OpenTelemetry has for that, so that a page needs none of it. */
export function unseen<T>(run: () => T): T {
  const { context } = (globalThis as { [key: symbol]: { context?: Contexts } | undefined })[Symbol.for("opentelemetry.js.api.1")] ?? {};
  return context ? context.with(context.active().setValue(Symbol.for("OpenTelemetry SDK Context Key SUPPRESS_TRACING"), true), run) : run();
}
