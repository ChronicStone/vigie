import type { ReactNode } from "react";
import { Ident, Line } from "./ident.tsx";
import { asOf } from "./names.ts";
import css from "./named.module.css";
import { PixelIcon, type Kind } from "./pixel.tsx";

/** A job and a schedule are named in code, so a machine reads them. A service and a provider have a name that people say. */
const MONO = new Set<Kind>(["queue", "clock"]);
/** An icon and a name in a row, 10 px apart. A name in one word is cut before its end, a sentence at its end. */
export function Named({ kind, bad, children }: { kind: Kind; bad?: boolean; children: ReactNode }) {
  return <span className={css.named}><PixelIcon kind={kind} size={12.6} bad={bad} />{typeof children !== "string" ? <span>{children}</span> : <span data-line="" title={children}>{MONO.has(kind) && !children.includes(" ") ? <Ident>{children}</Ident> : <Line as={asOf(kind)}>{children}</Line>}</span>}</span>;
}
