import { createContext, use, useCallback, useState, type ReactNode } from "react";
import { QUIET, TONES } from "./figures.ts";
import type { Tone } from "../kit/chart/chart.tsx";

const Kept = createContext<Map<string, Tone> | null>(null);

/** Inside, a name keeps its shade: the same machine is the same line on every chart, and stays it when the ranks change. */
export function OneShade({ children }: { children: ReactNode }) {
  const [kept] = useState(() => new Map<string, Tone>());
  return <Kept value={kept}>{children}</Kept>;
}

/** Gives each line of one chart its shade: the one its name has already, the one it had last time, or the first this chart does not use. `taken`: a shade the chart uses for something else. */
export function useShades() {
  const kept = use(Kept);
  return useCallback((names: readonly string[], taken?: Tone, last?: Last) => shadesOf(names, kept ?? new Map(), taken, last), [kept]);
}

/** The same for the lines of one chart. Of releases, the newest is the blue one, and those before it are quiet. */
export function tonesOf(lines: readonly { label: string; old?: true }[], shades: ReturnType<typeof useShades>, taken?: Tone, last?: Last): Tone[] {
  if (!lines.some(({ old }) => old)) return shades(lines.map(({ label }) => label), taken, last);
  let before = 0;
  const newest: Tone = taken !== 1 ? 1 : 2;
  return lines.map(({ old }) => (old ? QUIET[before++ % QUIET.length]! : newest));
}

type Last = readonly { label: string; tone: Tone }[];
export function shadesOf(names: readonly string[], kept: Map<string, Tone>, taken?: Tone, last?: Last): Tone[] {
  const used = new Set<Tone>(taken === undefined ? [] : [taken]);
  const shades = names.map((name) => {
    const had = kept.get(name) ?? last?.find(({ label }) => label === name)?.tone;
    if (had === undefined || used.has(had)) return null;
    used.add(had);
    if (!kept.has(name)) kept.set(name, had);
    return had;
  });
  return shades.map((shade, i) => {
    if (shade !== null) return shade;
    const free = TONES.find((tone) => !used.has(tone)) ?? TONES[i % TONES.length]!;
    used.add(free);
    if (!kept.has(names[i]!)) kept.set(names[i]!, free);
    return free;
  });
}
