const kept = new Map<string, { until: number; answer: Promise<unknown> }>();

/** What many ask for at once and may be a little old is read once. The name says all that the answer depends on, whoever may read it too. */
export function keep<T>(name: string, lasts: number, read: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const known = kept.get(name);
  if (known && known.until > now) return known.answer as Promise<T>;
  for (const [other, { until }] of kept) if (until <= now) kept.delete(other);
  const answer = read();
  const mine = { until: now + lasts, answer };
  kept.set(name, mine);
  // A failure is not an answer: the next one asks again.
  answer.catch(() => kept.get(name) === mine && kept.delete(name));
  return answer;
}
