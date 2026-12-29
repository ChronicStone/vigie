import { Field } from "../kit/index.ts";
import { readSearch } from "../kit/log.ts";

/** A search with fields in it, `status>=500 route:/v1/cart`, each read in its colour while it is typed. */
export function QueryField({ label, hint = label, loud, value, onChange, onDone, onLeave, onEnter }: { label: string; /** What can be typed, while nothing is. */ hint?: string; /** Words that mean something by themselves: `failed`. */ loud?: readonly string[]; value: string; onChange: (value: string) => void; /** Enter, or the cursor left it: what was typed is whole. */ onDone?: () => void; /** Escape, or the arrow down: on to the list it is over. */ onLeave?: () => void; onEnter?: () => void }) {
  return <Field label={label} hideLabel icon="search" placeholder={hint} shortcut="/" written={readSearch(value, loud)} value={value} onValueChange={(next: string) => onChange(next)} onBlur={onDone} onLeave={onLeave} onEnter={onDone ? () => { onDone(); onEnter?.(); } : onEnter} />;
}
