import { useEffect, useRef, useState } from "react";
import { Dialog, Kbd } from "../kit/index.ts";
import css from "./keys.module.css";
import { useGo } from "./go.tsx";
import { JUMPS } from "./places.ts";

/** Keys that work on every page. The list on "?" is drawn from this and from the places, so it cannot lie. */
const EVERYWHERE = [["mod+K", "Find anything"], ["/", "Find on this page"], ["j", "Next row"], ["k", "Previous row"], ["Enter", "Open the row"], ["?", "This list"]] as const;
/** In the hands of who edits a dashboard. The first arrow takes the first chart. */
const ON_BOARD = [["Arrows", "Go to a chart"], ["shift+Arrows", "Take one more"], ["alt+Arrows", "Move it"], ["alt+shift+Arrows", "Resize it"], ["Backspace", "Remove it"], ["mod+D", "Copy it"], ["mod+Z", "Undo"]] as const;
const LETTER_WAIT = 900;

const typing = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable], [role=textbox]"));

/** The first list of the page takes the key, wherever one stood. In it, it answers by itself. */
function walk(event: KeyboardEvent) {
  const list = [...document.querySelectorAll<HTMLElement>("main [role=grid][tabindex='0'], main [role=treegrid] button[role=row]")].find((one) => one.checkVisibility());
  if (!list || list.closest("[role=grid], [role=treegrid]")?.contains(event.target as Node)) return false;
  list.focus();
  if (list.getAttribute("role") === "grid") list.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, bubbles: true, cancelable: true }));
  return true;
}

export function Keys({ onFind }: { onFind: () => void }) {
  const [open, setOpen] = useState(false);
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
  return (
    <Dialog open={open} onOpenChange={setOpen} kind="settings" title="Keyboard">
      <div className={css.keys}>
        <dl>{[...(open && document.querySelector("[data-board]") ? ON_BOARD : []), ...EVERYWHERE].map(([keys, what]) => <div key={keys}><dt>{what}</dt><dd><Kbd keys={keys} /></dd></div>)}</dl>
        <dl>{[...JUMPS].map(([key, { label }]) => <div key={key}><dt>{label}</dt><dd><Kbd keys="G" /> <Kbd keys={key.toUpperCase()} /></dd></div>)}</dl>
      </div>
    </Dialog>
  );
}
