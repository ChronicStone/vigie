import css from "./chip.module.css";
import { Read } from "./ident.tsx";
import { Icon } from "./icon.tsx";

/** What the page is narrowed to: blue, like the row it came from. A press takes it off. */
export function Chip({ children, onRemove }: { children: string; onRemove: () => void }) {
  return <button type="button" className={css.chip} aria-label={`Stop showing only ${children}`} title={children} onClick={onRemove}><span><Read>{children}</Read></span><Icon name="close" size={12} /></button>;
}
