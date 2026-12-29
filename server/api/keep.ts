import { forEveryone } from "../access/asking.ts";
import { whoReads } from "../access/reading.ts";

const kept = new Map<string, { until: number; answer: Promise<unknown> }>();

/** What many ask for at once and may be a little old is read once. The name says all that was asked. Who reads is added to it here, so nobody is given what somebody else may read: what is the same for everyone is asked inside `forVigie`. `isWorth`: an answer that is not is shared by those who ask while it comes, and then asked again. */
export function keep<T>(asked: string, lasts: number, read: () => Promise<T>, isWorth: (answer: T) => boolean = () => true): Promise<T> {
  const now = Date.now();
  const name = `${whoReads()} ${asked}`;
  const known = kept.get(name);
  if (known && known.until > now) return known.answer as Promise<T>;
  for (const [other, { until }] of kept) if (until <= now) kept.delete(other);
  // Whoever asked first may leave while others wait for it. The store ends what takes too long.
  const answer = forEveryone(read);
  const mine = { until: now + lasts, answer };
  kept.set(name, mine);
  // A failure is not an answer: the next one asks again.
  const forget = () => kept.get(name) === mine && kept.delete(name);
  answer.then((said) => isWorth(said) || forget(), forget);
  return answer;
}
