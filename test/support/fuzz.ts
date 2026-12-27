/** Numbers that look random and are the same every time, so a failure comes back when the test runs again. */
export function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const WORDS = ["", "a", "caffè\n", "{{ default }}", "2026-12-23", "-1", "1e400", "__proto__", "constructor", "\u0000", "GET /x", "https://x.example/?a=1", "x".repeat(9_000)];
const NUMBERS = [0, -1, 1.5, 1e21, 1_798_057_574, Number.MAX_SAFE_INTEGER, 1e-9];

/** Runs a test many times on made-up JSON. */
export function fuzz(times: number, run: (with_: { int: (below: number) => number; one: <T>(from: readonly T[]) => T; any: () => unknown }) => void) {
  for (let turn = 0; turn < times; turn++) {
    const int = numbers(turn);
    const one = <T>(from: readonly T[]) => from[int(from.length)]!;
    const any = (depth = 3): unknown => {
      const kind = int(depth ? 7 : 5);
      if (kind === 0) return null;
      if (kind === 1) return int(2) === 1;
      if (kind === 2) return one(NUMBERS);
      if (kind < 5) return one(WORDS);
      if (kind === 5) return Array.from({ length: int(4) }, () => any(depth - 1));
      return Object.fromEntries(Array.from({ length: int(4) }, () => [one(WORDS), any(depth - 1)]));
    };
    try {
      run({ int, one, any });
    } catch (error) {
      throw new Error(`Turn ${turn}`, { cause: error });
    }
  }
}
