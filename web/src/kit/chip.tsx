import css from "./chip.module.css";
import { FieldName, Read } from "./ident.tsx";
import { Icon } from "./icon.tsx";

/** What the page is narrowed to: blue, like the row it came from. A press takes it off. */
export function Chip({ children, of, onRemove }: { children: string; /** The field it is a value of, and the sign between them when it is not "is": "status", "export.rows >". */ of?: string; onRemove: () => void }) {
  const says = of ? `${of} ${children}` : children;
  return <button type="button" data-piece="chip" className={css.chip} aria-label={`Stop showing only ${says}`} title={says} onClick={onRemove}><span>{of && <small><FieldName>{of}</FieldName> </small>}<Read>{children}</Read></span><Icon name="close" size={12} /></button>;
}
