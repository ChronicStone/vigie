import { createContext, use, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import css from "./kit.module.css";
import { keepRoom } from "./media.ts";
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
  useEffect(() => (root ? keepRoom(root) : undefined), [root]);
  return (
    <div ref={setRoot} data-kit={theme} className={css.kit}>
      <Layer value={layer}>{children}</Layer>
      <div ref={setLayer} />
      <Toaster />
    </div>
  );
}

/** Text for a screen reader only. It keeps what it is given: a dialog is named by the id its title gets. */
export function Hidden(props: Omit<ComponentProps<"span">, "className">) {
  return <span {...props} className={css.hidden} />;
}
