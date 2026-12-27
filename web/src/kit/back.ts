import { useEffect, useMemo } from "react";

/** What was pressed last. Safari does not give the focus to a button that a pointer presses. */
let pressed: Element | null = null;
if (typeof document !== "undefined") addEventListener("pointerdown", ({ target }) => { pressed = target instanceof Element ? target.closest("button, a, [tabindex]") : null; }, { capture: true, passive: true });

/** What someone was on. An item of a menu goes away with it: then it is the button of that menu. */
function whereOne(): HTMLElement | null {
  const at = document.activeElement === document.body ? pressed : document.activeElement;
  return at?.closest("[role=menu]") ? document.querySelector<HTMLElement>("[aria-haspopup=menu][aria-expanded=true]") : (at as HTMLElement | null);
}

/** Once what was open is closed, the focus goes back to where it was opened from, also when the page takes it away instead of closing it. Where that is gone too, to the page. */
export function useWayBack(open: boolean) {
  const from = useMemo(() => (open ? whereOne() : null), [open]);
  useEffect(() => {
    if (!open) return;
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        (from?.isConnected ? from : document.querySelector<HTMLElement>("main[tabindex]"))?.focus({ preventScroll: true });
      });
    };
  }, [open, from]);
}
