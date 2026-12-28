import type { ReactNode } from "react";
import css from "./noted.module.css";

/** A name in a row, and after it what is said of it: a plain fact, and what somebody has to look at. */
export function Noted({ side, soon, late, children }: { /** The name itself says it: "Was refused" */ late?: boolean; /** "In code", "2 times" */ side?: ReactNode; /** "Nowhere", "Was refused" */ soon?: string | false; children: ReactNode }) {
  return <span className={css.noted}><b data-soon={late || undefined}>{children}</b>{side && <span>{side}</span>}{soon && <span data-soon="">{soon}</span>}</span>;
}
