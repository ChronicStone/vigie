/** What the logger of an app says of a whole request, or of a whole run: on the event that Vigie has of it, where a customer, a flow or a filter finds it, as with `set` of the SDK. */
import { masked } from "./masks.ts";
import { type Log, openLog } from "./recorder.ts";
import { carry, given as contexts, keepHere } from "./runtime.ts";
import { isOver } from "./work.ts";
import { flatten } from "./written.ts";

type Fields = Record<string, unknown>;
const SAYS = "what the logger says of it";
let isCarried = false;

const BAD = ["warn", "error", "fatal"];
/** `level`: how bad the app says it was. Vigie may know worse. `on`: the event, when the app is no longer in it. False: this is in none, or its event has left. */
export function sayOnIt(fields: Fields, level?: unknown, on?: Log): boolean {
  const said = masked(fields);
  const isBad = BAD.includes(level as string);
  const log = on ?? openLog();
  if (log) {
    if (!on && isOver(log)) return false;
    log.set(said);
    if (isBad) log.setLevel(level as "warn", true);
    return true;
  }
  if (!isCarried) carry(SAYS, () => (contexts()[SAYS] as Fields | undefined) ?? {});
  isCarried = true;
  return keepHere(SAYS, { [SAYS]: { ...(contexts()[SAYS] as Fields | undefined), ...flatten(said), ...(isBad && { "vigie.level": level }) } });
}
