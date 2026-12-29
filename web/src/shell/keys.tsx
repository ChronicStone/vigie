import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useGo } from "./go.tsx";
import { JUMPS } from "./places.ts";

/** Most never ask for it: it comes the first time it is opened. */
const KeyList = lazy(() => import("./key-list.tsx"));
const LETTER_WAIT = 900;

const typing = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable], [role=textbox]"));

/** The first list of the page takes the key, wherever one stood. In it, it answers by itself. */
function walk(event: KeyboardEvent) {
  const list = [...document.querySelectorAll<HTMLElement>("main [role=grid][tabindex='0']")].find((one) => one.checkVisibility());
  if (!list || list.contains(event.target as Node)) return false;
  list.focus();
  list.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, bubbles: true, cancelable: true }));
  return true;
}

export function Keys({ onFind }: { onFind: () => void }) {
  const [open, setOpen] = useState<boolean>();
  const go = useGo();
  const jumping = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.defaultPrevented) {
        event.preventDefault();
        return onFind();
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (jumping.current) {
        clearTimeout(jumping.current);
        jumping.current = null;
        const jump = JUMPS.get(event.key);
        if (jump) {
          event.preventDefault();
          event.stopImmediatePropagation();
          go(jump.to);
        }
        return;
      }
      if (document.querySelector("[data-kit] [role=dialog], [data-kit] [role=menu]")) return;
      if (event.key === "g") jumping.current = setTimeout(() => { jumping.current = null; }, LETTER_WAIT);
      else if (event.key === "?") setOpen(true);
      else if (event.key === "/") {
        const field = document.querySelector<HTMLInputElement>("main input[type=search]");
        if (field) { event.preventDefault(); field.focus(); }
      } else if ((event.key === "j" || event.key === "k") && walk(event)) event.preventDefault();
    };
    window.addEventListener("vigie:keys", show);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("vigie:keys", show);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [go, onFind]);
  return open !== undefined && <Suspense fallback={null}><KeyList open={open} onOpenChange={setOpen} /></Suspense>;
}
