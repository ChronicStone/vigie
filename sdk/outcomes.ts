/**
 * How a piece of work ended is one of five words, and every screen counts by them. Another one is kept on the event as it
 * is, and counts nowhere: it is said once while the app is being written, when somebody can still choose.
 */
import { inDevelopment } from "./runtime.ts";
import { say } from "./say.ts";

const KNOWN = ["succeeded", "failed", "denied", "skipped", "retry"] as const;
type Known = (typeof KNOWN)[number];
/** Written by us, or by the library of a queue, and nobody's to change. */
const NOT_YOURS = new Set(["aborted", "recovered"]);
/** What people write for each. The one that is nearest in letters is rarely the one that is meant. */
const MEANT: Record<Known, RegExp> = {
  failed: /fail|err|crash|broke|time[ds]?[ _-]?out|invalid|unsuccess/,
  denied: /den(?:y|ied)|forbid|forbad|refus|reject|unauth|block|not[ _-]?allowed/,
  retry: /retr|again|later|postpone|requeue|delay/,
  skipped: /skip|ignor|duplicat|not[ _-]?found|missing|none|empty|noop|no[ _-]op|already|unchanged|cancel|nothing|not[ _-]/,
  succeeded: /succe|^ok(?:ay)?$|done|complet|finish|found|sent|created|updated|saved|processed|accepted|paid|pass/,
};
export const nearest = (word: string) => (Object.keys(MEANT) as Known[]).find((known) => MEANT[known].test(word.toLowerCase()));

/** An event of the app as it leaves. One of `defineEvent` has fields of its own, whatever their names. */
export function sayOutcome(event: Record<string, unknown>): void {
  if (!inDevelopment()) return;
  const { outcome: word, operation } = event;
  if (typeof word !== "string" || !word || "vigie.is" in event || NOT_YOURS.has(word) || (KNOWN as readonly string[]).includes(word)) return;
  const near = nearest(word);
  say(`The outcome "${word.slice(0, 60)}"${typeof operation === "string" ? ` of ${operation}` : ""} is none that Vigie counts: ${KNOWN.join(", ")}.${near ? ` The nearest is "${near}".` : ""} A word of your own fits in \`reason\`.`);
}
