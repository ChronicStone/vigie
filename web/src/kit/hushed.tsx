import type { ReactNode } from "react";
import css from "./hushed.module.css";

/** The menu of a tile: there when the tile is under the pointer or has the focus, and always under a finger. Its place is kept, so nothing moves. The tile carries data-more-in. */
export const Hushed = ({ children }: { children: ReactNode }) => <span className={css.hushed} data-more="">{children}</span>;
