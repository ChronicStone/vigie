/**
 * The same few hundred texts come back at each request: a statement, a route, a level. What was made of one is kept beside it.
 * Of those that never come back, the last ones only: once there are too many letters, the oldest half is forgotten.
 */
const MOST = 250_000;
const LONGEST = 8_000;
export function readOnce(read: (text: string) => string, isKept: (text: string, made: string) => boolean = () => true): (text: string) => string {
  let [now, before, held] = [new Map<string, string>(), new Map<string, string>(), 0];
  return (text) => {
    const known = now.get(text);
    if (known !== undefined) return known;
    const made = before.get(text) ?? read(text);
    if (text.length > LONGEST || !isKept(text, made)) return made;
    // A short text takes a place too.
    held += 100 + text.length;
    if (held > MOST) [now, before, held] = [new Map(), now, 0];
    now.set(text, made);
    return made;
  };
}
/** For what hides: a text that had something to hide is not kept, since what was hidden would stay in memory. */
export const readOnceClean = (hide: (text: string) => string) => readOnce(hide, (text, said) => said === text);
