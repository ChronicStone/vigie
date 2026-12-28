import { Ident, Line } from "../ident.tsx";
import { methodInk, type NameOf } from "../names.ts";
import css from "./chart.module.css";
import type { Tone } from "./chart.tsx";
import { toneStyle } from "./tone.ts";

/** The name of one line of a chart where it has a row of its own, behind the shade it is drawn in. `isOff`: it was taken off the drawing. */
export function Shade({ tone, isOff, as, children }: { /** Left out: it is drawn nowhere. */ tone?: Tone; isOff?: boolean; as?: NameOf; children: string }) {
  // The paths of routes stand under each other, whatever the length of their method.
  const [verb, path] = children.split(/ (.*)/);
  return <span className={css.named} data-off={isOff || undefined} style={tone && toneStyle(tone)} title={children}>{tone && <i aria-hidden="true" />}{path && methodInk(verb!) ? <Ident lead={verb}>{path}</Ident> : <Line as={as}>{children}</Line>}</span>;
}
