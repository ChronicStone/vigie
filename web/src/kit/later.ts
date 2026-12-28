import { useEffect, useState, useSyncExternalStore, type KeyboardEvent } from "react";

const SOONER = ["pointerdown", "pointermove", "keydown", "focusin"] as const;
/** One that failed has no rules, or does not let them be read. */
function isEmpty({ sheet }: HTMLLinkElement) {
  try { return !sheet?.cssRules.length; } catch { return true; }
}

/** Parts that a page is read without. They come right after it, and at once when a hand moves. One that did not come is asked for again. `name`: of their file. */
function later<Parts>(name: string, first: () => Promise<Parts>) {
  let there: Parts | null = null;
  let asked: Promise<Parts> | null = null;
  const waiting = new Set<() => void>();

  /** Safari keeps in mind that an address did not answer: the second time it is another one. A sheet that did not come is asked for again as well. */
  let tries = 0;
  const again = ({ href }: HTMLLinkElement) => `${href.replace(/\?.*/, "")}?${tries}`;
  const found = (rel: string) => [...document.querySelectorAll<HTMLLinkElement>(`link[rel=${rel}]`)].filter(({ href }) => new RegExp(`/${name}-[\\w-]+\\.\\w+(\\?|$)`).test(href));
  function load(): Promise<Parts> {
    const [file] = tries++ ? found("modulepreload") : [];
    if (!file) return first();
    for (const sheet of found("stylesheet").filter(isEmpty)) sheet.replaceWith(Object.assign(document.createElement("link"), { rel: "stylesheet", href: again(sheet) }));
    return import(/* @vite-ignore */ again(file)) as Promise<Parts>;
  }
  const parts = () => (asked ??= load().then(
    (came) => {
      there = came;
      for (const tell of waiting) tell();
      return came;
    },
    (error: unknown) => { asked = null; throw error; },
  ));

  /** The network was away for a moment: whatever is pressed next asks again. */
  function ask() {
    if (!there) parts().catch(() => { for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, ask, { once: true, passive: true }); });
  }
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
  const useParts = () => useSyncExternalStore(listen, () => there, () => null);
  /** For what only exists inside one of them, or opens one now. */
  function useOpen() {
    const came = useParts();
    useEffect(() => { if (!came) ask(); }, [came]);
    return came;
  }
  /**
   * For the button of a menu or of a list. It is the same button until it is pressed, whenever the rest comes: what is under
   * a finger, or has the focus, is never replaced. The parts are there once it was pressed, and open at once.
   */
  function useWhenPressed() {
    const came = useParts();
    const [pressed, setPressed] = useState(false);
    const press = () => { setPressed(true); ask(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      press();
    };
    return [pressed ? came : null, { onClick: press, onKeyDown }] as const;
  }
  return { parts, useParts, useOpen, useWhenPressed };
}

/** Menus, lists, dialogs and tooltips: they weigh as much as the page. */
export const { parts: popups, useParts: usePopups, useOpen: useOpenPopups, useWhenPressed } = later("popups", () => import("./popups/index.ts"));
/** What a question opens on. Few pages ask one, so it is a file of its own. */
export const { useWhenPressed: useWhenAsked } = later("answers", () => import("./popups/answers.tsx"));
