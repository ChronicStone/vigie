import { createContext, use, useEffect, useState, type ReactNode } from "react";
import css from "./kit.module.css";
import { listenForShortcuts } from "./shortcut.ts";
import { Toaster } from "./toast.tsx";
import "./tokens.css";

export type Theme = "dark" | "light";

const Layer = createContext<HTMLElement | null>(null);

/** Where menus, tooltips and dialogs are drawn: inside the kit, so they keep its theme. */
export const useLayer = () => use(Layer);

const Flat = createContext(false);
/** In Settings: cards on a ground, no header lit from above, no icon in the head of a dialog. */
export const useFlat = () => use(Flat);

/** The root of every V2 screen. Tokens, fonts and shortcuts stop at its edge. `flat`: what opens over the page is flat too. */
export function Kit({ theme, flat = false, children }: { theme: Theme; flat?: boolean; children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useEffect(() => (root ? listenForShortcuts(root) : undefined), [root]);
  return (
    <div ref={setRoot} data-kit={theme} className={css.kit}>
      <Flat value={flat}><Layer value={layer}>{children}</Layer></Flat>
      <div ref={setLayer} data-flat={flat || undefined} />
      <Toaster />
    </div>
  );
}

/** Text for a screen reader only. */
export function Hidden({ children }: { children: ReactNode }) {
  return <span className={css.hidden}>{children}</span>;
}
