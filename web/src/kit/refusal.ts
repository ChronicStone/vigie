import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import type { Trouble } from "./answer.ts";
import { toast } from "./toast.tsx";

/** The blocks, the headers and the dialogs on screen, and how each is told that what was pressed in it was refused. */
const places = new Map<Element, Dispatch<SetStateAction<Trouble | null>>>();
/** Where somebody pressed last, and the last time it was not in a dialog: one that asks is gone when its answer comes. */
let pressed: Element | undefined;
let under: Element | undefined;
function look({ target }: Event) {
  if (!(target instanceof Element)) return;
  let place: Element | null = target;
  while (place && !places.has(place)) place = place.parentElement;
  // A menu is over the page: it was opened from where it is about.
  if (!place && target.closest("[role=menu], [role=listbox]")) return;
  pressed = place ?? undefined;
  if (!target.closest("[role=dialog], [role=alertdialog]")) under = pressed;
}
if (typeof document !== "undefined") for (const event of ["click", "keydown"]) document.addEventListener(event, look, true);

/** Says why what was just pressed was not done: in the header of the block it was pressed in, or of the first one for a button of the top bar. It stays until it is done, or closed. */
export function refuse({ away = false, says, again }: { /** Nothing answered. */ away?: boolean; says?: string; /** The same once more. Left out when it would be refused again. */ again?: () => Promise<unknown> }) {
  const place = [pressed, under].find((one) => one?.isConnected && places.has(one)) ?? [...document.querySelectorAll("main [data-piece]")].find((one) => places.has(one));
  const tell = place && places.get(place);
  if (!tell) return toast(says ?? "Vigie does not answer");
  const close = () => tell(null);
  const said = { away, says, close, working: false };
  const retry = again && (() => { tell({ ...said, working: true, retry }); again().then(close, () => tell((now) => (now?.working ? { ...said, retry } : now))); });
  tell({ ...said, retry });
}

/** For a piece that is such a place: what was refused in it, and the ref of its box. */
export function useRefusal() {
  const [refusal, tell] = useState<Trouble | null>(null);
  const place = useCallback((node: Element | null) => {
    if (!node) return;
    places.set(node, tell);
    return () => { places.delete(node); };
  }, []);
  return [refusal, place] as const;
}
