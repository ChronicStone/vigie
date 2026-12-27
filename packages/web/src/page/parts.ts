// The same as sdk/parts.ts, to the letter: this package installs no other. A test holds it.
/**
 * What a page sends, cut to what a browser takes. It refuses more than 64 kB in calls that outlive their page, counted in
 * bytes and all together, and a call that was refused for that is refused each time.
 */
export const KEPT = 60_000;
const AT_ONCE = 30_000;

export const weigh = (text: string) => new TextEncoder().encode(text).length;
/** How many of the first ones leave together, and what they weigh. There is always one, however large. */
export function fitting(all: readonly unknown[]): { many: number; size: number } {
  let [many, size] = [0, 0];
  for (const one of all) {
    let more = 0;
    // What JSON has no word for weighs nothing: it is left out below.
    try { more = weigh(JSON.stringify(one)) + 1; } catch {}
    if (size && size + more > AT_ONCE) break;
    many++;
    size += more;
  }
  return { many, size };
}

/** Each by itself, so that one without a text takes no other along. Undefined: nothing is left of them. */
export function listed(all: readonly unknown[], without?: (error: unknown) => void): string | undefined {
  const texts: string[] = [];
  for (const one of all) try { texts.push(JSON.stringify(one)); } catch (error) { without?.(error); }
  return texts.length ? `[${texts.join()}]` : undefined;
}
