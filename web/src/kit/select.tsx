import { Button } from "./button.tsx";
import { Read } from "./ident.tsx";
import { Labelled } from "./labelled.tsx";
import { useWhenPressed } from "./later.ts";
import type * as Popups from "./popups/select.tsx";

export type { Option } from "./popups/select.tsx";

/** One choice in a list too long to lay out. Up to five short choices, use Segmented. */
export function Select<Value extends string>(select: Omit<Parameters<typeof Popups.Select<Value>>[0], "pressed">) {
  const [parts, press] = useWhenPressed();
  if (parts) return <parts.Select {...select} pressed />;
  const { options, value, onChange: _, disabled, quiet, ...labelling } = select;
  return <Labelled {...labelling} disabled={disabled}><Button caret kind={quiet ? "quiet" : undefined} disabled={disabled} aria-label={labelling.label} role="combobox" aria-haspopup="listbox" aria-expanded={false} {...press}><Read>{options.find((option) => option.value === value)?.label ?? ""}</Read></Button></Labelled>;
}
