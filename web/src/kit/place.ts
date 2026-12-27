import { createContext } from "react";

/** Where something is said to be absent. On a page there is room for its shape and a block in front of it. "drawn": the shape is there already. In a block, a line is enough. */
export const Place = createContext<"page" | "drawn" | "block">("page");
