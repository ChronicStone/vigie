import { type Answer, certain, count, unexplained } from "./answer.ts";

export type AlarmRecord = { fired: number; right: number; wrong: number; days: number };

const FEWEST = 3;

/**
 * "Fired 8 times in 30 days, and nobody ever acted". An alarm was right when someone said so, or fixed or followed what it
 * showed, and wrong when it was called expected. Said from 3 times: before that, once or twice says little.
 */
export function alarmRecord({ fired, right, wrong, days }: AlarmRecord): Answer {
  const over = `in ${days} days`;
  if (!fired) return certain(`Never fired ${over}`);
  const times = `Fired ${fired === 1 ? "once" : count(fired, "time")} ${over}`;
  const unjudged = fired - right - wrong;
  const proof = [`${right} right, ${wrong} wrong, ${unjudged} nobody judged.`];
  if (fired < FEWEST) return certain(times, ...proof);
  if (!right && !wrong) return certain(`${times}, and nobody ever acted`, ...proof);
  if (!right) return certain(`${times}, and it was never right`, ...proof);
  if (wrong > right) return certain(`${times}, and wrong ${count(wrong, "time")} out of ${right + wrong} judged`, ...proof);
  return unjudged > right + wrong ? unexplained(`${times}. Most of them were never judged.`, ...proof) : certain(`${times}, and right ${count(right, "time")} out of ${right + wrong} judged`, ...proof);
}
