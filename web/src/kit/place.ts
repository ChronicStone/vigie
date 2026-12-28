import { createContext } from "react";

/** Where something is said to be absent. Alone on a page it is a block, in a block it is a line of it. "cards": a page of Settings, where nothing runs while it waits. */
export const Place = createContext<"page" | "cards" | "block">("page");
