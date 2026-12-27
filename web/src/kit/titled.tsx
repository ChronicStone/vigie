import type { ReactNode } from "react";
import { PixelIcon, type Kind } from "./pixel.tsx";
import css from "./titled.module.css";

/** A row of a list in two lines: what it is, and under it where it happens or what it watches. */
export function Titled({ kind, bad = false, title, tag, children }: { kind: Kind; bad?: boolean; title: ReactNode; tag?: ReactNode; /** The second line. */ children: ReactNode }) {
  return (
    <span className={css.titled}>
      <span className={css.what}><b title={typeof title === "string" ? title : undefined}>{title}</b>{tag}</span>
      <span className={css.where}><PixelIcon kind={kind} size={10.8} bad={bad} />{children}</span>
    </span>
  );
}
