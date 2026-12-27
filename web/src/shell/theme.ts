import { useSyncExternalStore } from "react";
import type { Theme } from "../kit/index.ts";

export type Choice = Theme | "system";
const KEY = "vigie.theme";
const light = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
const listeners = new Set<() => void>();

function read(): Choice {
  try {
    const kept = localStorage.getItem(KEY);
    return kept === "light" || kept === "system" ? kept : "dark";
  } catch {
    return "dark";
  }
}
let choice: Choice = typeof localStorage === "undefined" ? "dark" : read();

/** Run by the page before its first paint: someone who chose light never sees a dark screen first. Zod reads its setting as it loads, and without it tries to write code, which our pages forbid and Firefox reports as an error. */
export const BEFORE_PAINT = `globalThis.__zod_globalConfig={jitless:true};try{var c=localStorage.getItem("${KEY}")}catch{}document.documentElement.dataset.theme=c==="light"||c==="system"&&matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"`;

export function setTheme(next: Choice) {
  choice = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {}
  for (const listener of listeners) listener();
}

function listen(listener: () => void) {
  listeners.add(listener);
  light?.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    light?.removeEventListener("change", listener);
  };
}

export const useThemeChoice = () => useSyncExternalStore(listen, () => choice, () => "dark" as const);
export function useTheme(): Theme {
  return useSyncExternalStore(listen, () => (choice === "system" ? (light?.matches ? "light" : "dark") : choice), () => "dark" as const);
}
