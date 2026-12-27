import { type Answer, certain, clockOf, count, lasting, unexplained } from "./answer.ts";

/** Durations in ms. `usual` is the median of the 7 days before. */
type ProviderMinutes = { usual: number; minutes: readonly { at: number; calls: number; median: number }[] };

const TIMES = 2;
const FEWEST = 20;

/**
 * "Parcelo is slow for everyone since 14:02". Said when the calls around this one have a median of twice the usual or
 * more, over at least 20 calls. Otherwise this call was alone in it. Nothing when the call itself was not slow.
 */
export function providerCall({ provider, took, at, usual, minutes }: ProviderMinutes & { provider: string; took: number; at: number }): Answer | undefined {
  if (!usual || took < usual * TIMES) return undefined;
  const until = minutes.filter((minute) => minute.calls && minute.at <= at).toSorted((a, b) => b.at - a.at);
  const normal = until.findIndex(({ median }) => median < usual * TIMES);
  const slow = normal === -1 ? until : until.slice(0, normal);
  const calls = slow.reduce((sum, minute) => sum + minute.calls, 0);
  const proof = [`This call took ${lasting(took)}. Usually it is ${lasting(usual)}.`];
  if (calls >= FEWEST) {
    const median = slow.reduce((sum, minute) => sum + minute.median * minute.calls, 0) / calls;
    return certain(`${provider} is slow for everyone since ${clockOf(slow.at(-1)!.at)}`, ...proof, `${count(calls, "call")} since then, about ${lasting(median)} each.`);
  }
  // Several slow calls, or no other call to compare with: too few to speak for everybody.
  if (normal === -1 || calls > 1) return unexplained(`This call was slow. Only ${count(calls, "call")} to ${provider} around it, which is too few to say if it is slow for everyone.`, ...proof);
  return certain(`This one call was slow. ${provider} is normal.`, ...proof);
}
