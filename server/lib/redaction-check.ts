import { PIECE, type RedactionRules } from "./redact.ts";

/** What is wrong with a project's masking rules, before they are used on every event. */
export type RuleProblem = { rule: string; says: string };
const MOST = 200;
const LONGEST = 500;
/** One piece of text may take that long, and no more. */
const SLOW_MS = 25;

export function problemsOf(rules: RedactionRules): RuleProblem[] {
  const { attributes = [], paths = [], patterns = [] } = rules;
  const all = attributes.length + paths.length + patterns.length;
  if (all > MOST) return [{ rule: "", says: `There are ${all} rules, and each reads every event. Keep at most ${MOST}.` }];
  return [
    ...attributes.flatMap((name) => (/^[*.\s]*$/.test(name) ? [{ rule: name, says: "This would hide every field." }] : name.length > LONGEST ? [{ rule: name, says: "This name is too long." }] : [])),
    ...paths.flatMap((path) => (/[A-Za-z0-9]/.test(path) && path.length <= LONGEST ? [] : [{ rule: path, says: "Write a path such as `/webhooks`: what comes after it is masked." }])),
    ...patterns.flatMap(({ source, flags }) => {
      const says = patternProblem(source, flags);
      return says ? [{ rule: source, says }] : [];
    }),
  ];
}

function patternProblem(source: string, flags: string): string | undefined {
  if (source.length > LONGEST) return `This expression has ${source.length} characters. Keep it under ${LONGEST}.`;
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, flags.replace(/[gy]/g, ""));
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (pattern.test("")) return "This matches an empty text, so it would match everywhere.";
  return isSlow(pattern) ? "This takes too long on some texts. Say how many characters it may read, as in `[a-z]{1,60}` in place of `[a-z]+`." : undefined;
}

/**
 * Tries the texts an expression has most trouble with: its own characters repeated, then something that cannot match. The
 * length grows step by step and stops at the first slow one, so an expression that would take years is found in milliseconds.
 */
function isSlow(pattern: RegExp) {
  const written = pattern.source.replace(/\\u\{?([0-9a-f]{4,6})\}?|\\x([0-9a-f]{2})/gi, (_, long?: string, short?: string) => String.fromCodePoint(Math.min(Number.parseInt(long ?? short!, 16), 0x10ffff)));
  const literals = written.replace(/\\[a-zA-Z]|\{[\d,]*\}|\(\?<?[:=!]/g, "").match(/[\p{L}\p{N}@./_: -]+/gu) ?? [];
  const signs = [...new Set(written.replace(/\\[a-zA-Z]|\{[\d,]*\}|\(\?<?[:=!]/g, ""))].slice(0, 30);
  const units = new Set([..."a0A -_./@é", ...literals, literals.join(""), ...signs, "a0", "a ", "0 "]);
  // What repeats may only be read after what comes before it, such as an opening quote.
  const opening = /^(?:\\b|\^|\(\?:|\()*\\?([^\\[(.])/u.exec(written)?.[1] ?? "";
  for (const before of new Set(["", opening])) {
    for (const unit of units) {
      if (!unit) continue;
      for (let length = 8; length <= PIECE; length = Math.ceil(length * 1.15)) {
        const text = `${before}${unit.repeat(Math.ceil(length / unit.length)).slice(0, length)}\u0000`;
        // The clock can stop for another reason: a second look settles it.
        if (timed(pattern, text) > SLOW_MS && timed(pattern, text) > SLOW_MS) return true;
      }
    }
  }
  return false;
}
function timed(pattern: RegExp, text: string) {
  const started = performance.now();
  for (const _ of text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`)));
  return performance.now() - started;
}
