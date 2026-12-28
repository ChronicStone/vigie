import { createContext } from "react";

/** Where something is said to be absent. Alone on a page it is a block, in a block it is a line of it. */
export const Place = createContext<"page" | "block">("page");
