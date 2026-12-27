import type { ReactNode } from "react";
import { Kit } from "../kit/index.ts";
import { Mark } from "../shell/mark.tsx";
import { useTheme } from "../shell/theme.ts";
import css from "./door.module.css";

/** A page where someone who is in decides who comes in: no places, no search, only what is asked of them. */
export function Door({ who, children }: { /** The person who is signed in. */ who?: ReactNode; children: ReactNode }) {
  return (
    <Kit theme={useTheme()}>
      <div className={css.door}>
        <header className={css.bar}><Mark /><b>Vigie</b><span>{typeof location === "undefined" ? "" : location.host}</span>{who && <span className={css.who}>{who}</span>}</header>
        {children}
      </div>
    </Kit>
  );
}
