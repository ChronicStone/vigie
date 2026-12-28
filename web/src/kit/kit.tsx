import { createContext, use, useEffect, useState, type ReactNode } from "react";
import css from "./kit.module.css";
import { listenForShortcuts } from "./shortcut.ts";
import { Toaster } from "./toast.tsx";
import "./tokens.css";

export type Theme = "dark" | "light";

const Layer = createContext<HTMLElement | null>(null);

/** Where menus, tooltips and dialogs are drawn: inside the kit, so they keep its theme. */
export const useLayer = () => use(Layer);

/** The root of every V2 screen. Tokens, fonts and shortcuts stop at its edge. */
export function Kit({ theme, children }: { theme: Theme; children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useEffect(() => (root ? listenForShortcuts(root) : undefined), [root]);
  return (
    <div ref={setRoot} data-kit={theme} className={css.kit}>
      <Layer value={layer}>{children}</Layer>
      <div ref={setLayer} />
      <Toaster />
    </div>
  );
}

/** Text for a screen reader only. */
export function Hidden({ children }: { children: ReactNode }) {
  return <span className={css.hidden}>{children}</span>;
}
