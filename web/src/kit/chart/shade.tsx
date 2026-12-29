import { Ident, Line, nameWidth } from "../ident.tsx";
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
/** How wide that is, in px, before it is drawn: its shade, the room of a method, then its name. */
export function shadeWidth(text: string, as?: NameOf) {
  const [verb, path] = text.split(/ (.*)/);
  const [name, lead] = path && methodInk(verb!) ? [path, 48] : [text, 0];
  return 20 + lead + (nameWidth(name, as) ?? Math.ceil(name.length * 7.4));
}
