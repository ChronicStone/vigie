import { Field } from "../kit/index.ts";
import { readSearch } from "../kit/log.ts";

/** A search with fields in it, `status>=500 route:/v1/cart`, each read in its colour while it is typed. */
export function QueryField({ label, hint = label, loud, end, value, onChange, onLeave, onEnter }: { label: string; /** What can be typed, while nothing is. */ hint?: string; /** Words that mean something by themselves: `failed`. */ loud?: readonly string[]; /** What it found, at its end: "139 of 2,400". */ end?: string; value: string; onChange: (value: string) => void; /** Escape, or the arrow down: on to the list it is over. */ onLeave?: () => void; onEnter?: () => void }) {
  return <Field label={label} hideLabel icon="search" placeholder={hint} shortcut="/" written={readSearch(value, loud)} found={end} value={value} onValueChange={(next: string) => onChange(next)} onLeave={onLeave} onEnter={onEnter} />;
}
