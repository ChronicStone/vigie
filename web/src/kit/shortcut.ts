/**
 * A shortcut is written once, on the control that shows it: "R", "/", "mod+K", "shift+Enter".
 * The control prints the key and carries it in `data-shortcut`. One listener per kit finds it and presses it,
 * so a printed key always works and a key that works is always printed.
 */
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);

const GLYPHS: Record<string, string> = { mod: MAC ? "⌘" : "Ctrl", shift: "⇧", alt: MAC ? "⌥" : "Alt", enter: "↵", escape: "esc", arrowup: "↑", arrowdown: "↓" };
const SPOKEN: Record<string, string> = { mod: MAC ? "Meta" : "Control", shift: "Shift", alt: "Alt", enter: "Enter", escape: "Escape" };

const parts = (shortcut: string) => shortcut.split("+");
const capital = (key: string) => (key.length === 1 ? key.toUpperCase() : key);

/** "mod+K" as drawn on a key: ⌘K, or Ctrl K. A word after a glyph takes a space: ⇧ click. */
export function drawn(shortcut: string) {
  const keys = parts(shortcut).map((key) => GLYPHS[key.toLowerCase()] ?? capital(key));
  return keys.every((key) => key.length === 1) ? keys.join("") : keys.join(" ");
}

/** "mod+K" as `aria-keyshortcuts` wants it: Meta+K. */
export const spoken = (shortcut: string) => parts(shortcut).map((key) => SPOKEN[key.toLowerCase()] ?? capital(key)).join("+");

export function matches(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, shortcut: string) {
  const keys = parts(shortcut).map((key) => key.toLowerCase());
  const key = keys.pop();
  const wanted = new Set(keys);
  if (event.key.toLowerCase() !== key) return false;
  if ((MAC ? event.metaKey : event.ctrlKey) !== wanted.has("mod") || (MAC ? event.ctrlKey : event.metaKey)) return false;
  if (event.altKey !== wanted.has("alt")) return false;
  // Shift is part of typing "?", so it only counts beside a letter or a named key.
  return event.shiftKey === wanted.has("shift") || !/^([a-z]|.{2,})$/.test(key ?? "");
}

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target.matches("textarea, select, input:not([type=radio], [type=checkbox])"));
const isReachable = (element: Element) => !element.closest("[inert], [aria-hidden=true]") && element.checkVisibility();

/** An open menu, list or dialog takes the keys: nothing behind it answers. */
function scopeOf(root: HTMLElement) {
  return document.activeElement?.closest("[data-keys-stay-here]") ?? root;
}

export function listenForShortcuts(root: HTMLElement) {
  let held: HTMLElement | null = null;
  const release = () => {
    held?.removeAttribute("data-held");
    held = null;
  };
  const press = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    if (isTyping(event.target) && !event.metaKey && !event.ctrlKey) return;
    const control = [...scopeOf(root).querySelectorAll<HTMLElement>("[data-shortcut]")].findLast((element) => matches(event, element.dataset.shortcut ?? "") && isReachable(element));
    if (!control) return;
    event.preventDefault();
    event.stopPropagation();
    if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) return control.select();
    release();
    held = control;
    control.setAttribute("data-held", "");
    control.click();
  };
  // Capture, so a menu does not read the key as the start of a word to look for.
  window.addEventListener("keydown", press, true);
  window.addEventListener("keyup", release);
  window.addEventListener("blur", release);
  return () => {
    window.removeEventListener("keydown", press, true);
    window.removeEventListener("keyup", release);
    window.removeEventListener("blur", release);
  };
}
