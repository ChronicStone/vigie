import { createContext, type ReactNode, use, useCallback, useEffect, useId, useState } from "react";
import { Nothing } from "./nothing.tsx";

const Told = createContext<((id: string, has: boolean | null) => void) | null>(null);

/** Whether a chart, or a line of figures, has something in the period. undefined: its answer is on its way. null: it does not count, as the memory of a server that works for nobody. */
export function useTells(has: boolean | null | undefined) {
  const id = useId();
  const tell = use(Told);
  // On its way it is not known to have nothing.
  useEffect(() => tell?.(id, has === undefined ? true : has), [tell, id, has]);
  useEffect(() => () => tell?.(id, null), [tell, id]);
}

/** A dashboard where nothing happened says it once, over them: since when, and the way there. */
export function Silent({ children }: { children: ReactNode }) {
  const [told, setTold] = useState<ReadonlyMap<string, boolean>>(new Map());
  const tell = useCallback((id: string, has: boolean | null) => setTold((was) => {
    if (was.get(id) === (has ?? undefined)) return was;
    const next = new Map(was);
    if (has === null) next.delete(id);
    else next.set(id, has);
    return next;
  }), []);
  const isSilent = told.size > 0 && [...told.values()].every((has) => !has);
  return <Told value={tell}>{isSilent && <Nothing one="event" part="event" kind="boards" />}{children}</Told>;
}
