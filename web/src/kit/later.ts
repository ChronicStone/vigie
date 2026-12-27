import { useEffect, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type * as Parts from "./popups/index.ts";

type Popups = typeof Parts;

let there: Popups | null = null;
let asked: Promise<Popups> | null = null;
const waiting = new Set<() => void>();

/** Safari keeps in mind that an address did not answer: the second time it is another one. A sheet that did not come is asked for again as well. */
let tries = 0;
const again = ({ href }: HTMLLinkElement) => `${href.replace(/\?.*/, "")}?${tries}`;
const found = (rel: string) => [...document.querySelectorAll<HTMLLinkElement>(`link[rel=${rel}]`)].filter(({ href }) => /\/popups-[\w-]+\.\w+(\?|$)/.test(href));
/** One that failed has no rules, or does not let them be read. */
function isEmpty({ sheet }: HTMLLinkElement) {
  try { return !sheet?.cssRules.length; } catch { return true; }
}
function load(): Promise<Popups> {
  const [file] = tries++ ? found("modulepreload") : [];
  if (!file) return import("./popups/index.ts");
  for (const sheet of found("stylesheet").filter(isEmpty)) sheet.replaceWith(Object.assign(document.createElement("link"), { rel: "stylesheet", href: again(sheet) }));
  return import(/* @vite-ignore */ again(file)) as Promise<Popups>;
}

/** Menus, lists, dialogs and tooltips. A page is read before any of them opens, and they weigh as much as the page: they come right after it. One that did not come is asked for again. */
export const popups = () => (asked ??= load().then(
  (parts) => {
    there = parts;
    for (const tell of waiting) tell();
    return parts;
  },
  (error: unknown) => { asked = null; throw error; },
));

/** The network was away for a moment: whatever is pressed next asks again. */
function ask() {
  if (!there) popups().catch(() => { for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, ask, { once: true, passive: true }); });
}

const SOONER = ["pointerdown", "pointermove", "keydown", "focusin"] as const;
function whenDrawn() {
  const start = () => {
    for (const event of SOONER) window.removeEventListener(event, start);
    ask();
  };
  for (const event of SOONER) window.addEventListener(event, start, { passive: true });
  // Safari has no idle moment to wait for.
  if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 2000 });
  else setTimeout(start, 300);
}

function listen(tell: () => void) {
  if (!asked && waiting.size === 0) whenDrawn();
  waiting.add(tell);
  return () => void waiting.delete(tell);
}

/** Null until they are there. */
export const usePopups = () => useSyncExternalStore(listen, () => there, () => null);
/** For what only exists inside one of them, or opens one now. */
export function useOpenPopups() {
  const parts = usePopups();
  useEffect(() => { if (!parts) ask(); }, [parts]);
  return parts;
}

/**
 * For the button of a menu or of a list. It is the same button until it is pressed, whenever the rest comes: what is under
 * a finger, or has the focus, is never replaced. The parts are there once it was pressed, and open at once.
 */
export function useWhenPressed() {
  const parts = usePopups();
  const [pressed, setPressed] = useState(false);
  const press = () => { setPressed(true); ask(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    press();
  };
  return [pressed ? parts : null, { onClick: press, onKeyDown }] as const;
}
