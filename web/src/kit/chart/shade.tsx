import { Line } from "../ident.tsx";
import type { NameOf } from "../names.ts";
import css from "./chart.module.css";
import type { Tone } from "./chart.tsx";
import { toneStyle } from "./marks.tsx";

/** The name of one line of a chart where it has a row of its own, behind the shade it is drawn in. `isOff`: it was taken off the drawing. */
export function Shade({ tone, isOff, as, children }: { tone: Tone; isOff?: boolean; as?: NameOf; children: string }) {
  return <span className={css.named} data-off={isOff || undefined} style={toneStyle(tone)} title={children}><i aria-hidden="true" /><Line as={as}>{children}</Line></span>;
}
