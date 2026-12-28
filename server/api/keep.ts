const kept = new Map<string, { until: number; answer: Promise<unknown> }>();

/** What many ask for at once and may be a little old is read once. The name says all that the answer depends on, whoever may read it too. `isWorth`: an answer that is not is shared by those who ask while it comes, and then asked again. */
export function keep<T>(name: string, lasts: number, read: () => Promise<T>, isWorth: (answer: T) => boolean = () => true): Promise<T> {
  const now = Date.now();
  const known = kept.get(name);
  if (known && known.until > now) return known.answer as Promise<T>;
  for (const [other, { until }] of kept) if (until <= now) kept.delete(other);
  const answer = read();
  const mine = { until: now + lasts, answer };
  kept.set(name, mine);
  // A failure is not an answer: the next one asks again.
  const forget = () => kept.get(name) === mine && kept.delete(name);
  answer.then((said) => isWorth(said) || forget(), forget);
  return answer;
}
