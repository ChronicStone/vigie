import { createContext, type ReactNode } from "react";

/**
 * What the shell does for the thing a page is about, so that a small screen says and offers each thing once.
 * Without it (a rail, a copy someone was sent) the header keeps everything itself.
 */
export interface Page {
  /** Draws the menu of the thing: in its header, or at the end of the top bar where the bar folds. `waits`: what it offers is not known yet. */
  Menu: (menu: { waits: boolean; children: ReactNode }) => ReactNode;
  /** Its name can be read in the page: the bar does not say it again. */
  setNamed: (named: boolean) => void;
}
export const Page = createContext<Page | null>(null);

/** What the menu under it has at its end, whoever draws that menu: the tools the bar has no room for. */
export const MenuEnd = createContext<ReactNode>(null);
