import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from "react";

/** A list whose lines are pressed is one stop for Tab, then the arrows or j and k. Its lines carry data-press, and data-on for the one that is open. */
export function useOneStop(list: RefObject<HTMLElement | null>) {
  const here = useRef<HTMLElement | null>(null);
  const pressed = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-press]") ?? [])];
  // One of them holds the stop: the one that is open, else the first, and then the last one that was reached.
  useEffect(() => {
    const all = pressed();
    if (!here.current || !all.includes(here.current)) here.current = all.find((one) => one.hasAttribute("data-on")) ?? all[0] ?? null;
    for (const one of all) one.tabIndex = one === here.current ? 0 : -1;
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const all = pressed();
    const at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowDown: at + 1, j: at + 1, ArrowUp: at - 1, k: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined || !all[to] || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    all[to].focus();
  };
  const onFocus = ({ target }: FocusEvent) => {
    const one = (target as HTMLElement).closest<HTMLElement>("[data-press]");
    if (!one) return;
    if (here.current) here.current.tabIndex = -1;
    here.current = one;
    one.tabIndex = 0;
  };
  return { onKeyDown, onFocus };
}
