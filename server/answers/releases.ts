import { readable } from "../state/readable.ts";

/** Lines that are releases, the newest first: by when each was declared, or else by when it was first heard. */
export function newestFirst<T extends { id: string; values: readonly (number | null)[] }>(environment: string, lines: readonly T[], { start, step }: { start: number; step: number }): (T & { old?: true })[] {
  const declared = readable().query<{ at: number | null }, [string, string]>("SELECT min(at) AS at FROM deployments WHERE environment = ? AND version = ?");
  const began = new Map(lines.map(({ id, values }) => [id, declared.get(environment, id)?.at ?? start + values.findIndex((value) => Boolean(value)) * step]));
  return lines.toSorted((a, b) => began.get(b.id)! - began.get(a.id)!).map((line, i) => ({ ...line, values: whileOut(line.values, i > 0), ...(i > 0 && { old: true as const }) }));
}

/** Before a release went out, and after it was replaced, it has no value: a zero would be one. */
function whileOut(values: readonly (number | null)[], replaced: boolean): (number | null)[] {
  const [first, last] = [values.findIndex(Boolean), replaced ? values.findLastIndex(Boolean) : values.length];
  return values.map((value, i) => (first < 0 || i < first || i > last ? null : value));
}
