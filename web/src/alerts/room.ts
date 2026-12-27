import { useMemo, useSyncExternalStore } from "react";
import type { Columns } from "../kit/index.ts";

const TIGHT = "(min-width: 601px) and (max-width: 1180px)";
const watch = (changed: () => void) => {
  const query = matchMedia(TIGHT);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** Beside its rail on a small screen, a list keeps the columns people choose by. The rail has the others. */
export function useColumns<T extends object>(columns: Columns<T>, spared: readonly string[]): Columns<T> {
  const tight = useSyncExternalStore(watch, () => matchMedia(TIGHT).matches, () => false);
  return useMemo(() => (tight ? columns.filter((column) => !spared.includes(column.id ?? ("accessorKey" in column ? String(column.accessorKey) : ""))) : columns), [tight, columns, spared]);
}
