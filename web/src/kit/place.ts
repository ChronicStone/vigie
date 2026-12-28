import { createContext } from "react";

/** Where something is said to be absent. Alone on a page it is a block, in a block it is a line of it. "settings": a page of Settings, where nothing runs while it waits. */
export const Place = createContext<"page" | "settings" | "block">("page");

/** On a phone the tabs, the search and the rows of a list are blocks of their own, and so is each group of its rows. */
export const Apart = createContext(false);
