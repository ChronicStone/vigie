import { useState } from "react";
import { Field } from "../kit/index.ts";

/** A number, kept as it is typed. What is not one is said, and changes nothing. */
export function NumberField({ label, hideLabel, value, unit, whole = false, zero = false, disabled, onChange }: { label: string; hideLabel?: boolean; value: number | null; unit?: string; whole?: boolean; zero?: boolean; disabled?: boolean; onChange: (value: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const read = (typed: string) => { const number = Number(typed.trim().replace(",", ".")); return typed.trim() && Number.isFinite(number) && (zero ? number >= 0 : number > 0) && (!whole || Number.isInteger(number)) ? number : null; };
  const said = text ?? (value === null ? "" : String(Number(value.toPrecision(3))));
  return <Field label={label} hideLabel={hideLabel} inputMode="decimal" unit={unit} disabled={disabled} value={said} error={text !== null && read(text) === null ? (whole ? "A whole number" : "A number") : undefined} onValueChange={(typed: string) => { setText(typed); const number = read(typed); if (number !== null) onChange(number); }} onBlur={() => setText(null)} />;
}
